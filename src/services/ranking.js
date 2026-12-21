// Every 15 minutes (jobs/index.js): each host's popularity score and every account's level.
//
// Popularity, over the last 30 days, for approved active hosts (0 to 100, plus the admin boost 0-20):
//   30 x rating        Bayesian average (prior 3.5 with weight 5), scaled 1-5 -> 0-1
//   25 x paid minutes  minutes charged on calls to the host, / the highest of any host
//   15 x repeat callers  callers with 2+ answered calls, / the highest
//   15 x completed calls answered calls, / the highest
//   10 x gift coins    coins of gifts the host received, / the highest
//    5 x accept rate   direct calls answered / (answered + rejected + missed), 0 without calls
// Level: lifetime coins spent (calls, room entries, gifts) + earned (calls, rooms, gifts), see levelFor().
import { db } from '../db/knex.js';
import { levelFor } from './serializers.js';

export const WINDOW_DAYS = 30;
export const WEIGHTS = Object.freeze({ rating: 30, minutes: 25, repeat: 15, calls: 15, gifts: 10, accept: 5 });
const PRIOR = 3.5;
const PRIOR_WEIGHT = 5;

const byKey = (rows, key, value) => new Map(rows.map((r) => [r[key], value(r)]));
const num = (v) => Number(v ?? 0);

export async function recomputePopularity(now = new Date()) {
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000);
  const hosts = await db('users').where({ host_verification: 'approved', status: 'active' }).select('id', 'boost', 'popularity_score');
  if (!hosts.length) return 0;
  const isHost = (q, col) => q.whereIn(col, db('users').select('id').where({ host_verification: 'approved', status: 'active' }));

  const [ratings, calls, repeat, gifts] = await Promise.all([
    isHost(db('call_ratings'), 'host_id').where('created_at', '>=', since).groupBy('host_id').select('host_id').sum({ s: 'stars' }).count({ n: '*' }),
    isHost(db('calls'), 'callee_id')
      .where('created_at', '>=', since)
      .groupBy('callee_id')
      .select(
        'callee_id',
        db.raw('SUM(minutes_charged) AS minutes'),
        db.raw('SUM(started_at IS NOT NULL) AS answered'),
        db.raw("SUM(source = 'direct' AND started_at IS NOT NULL) AS accepted"),
        db.raw("SUM(source = 'direct' AND (started_at IS NOT NULL OR status IN ('rejected', 'missed'))) AS offered"),
      ),
    db
      .from(
        isHost(db('calls'), 'callee_id')
          .where('created_at', '>=', since)
          .whereNotNull('started_at')
          .groupBy('callee_id', 'caller_id')
          .havingRaw('COUNT(*) >= 2')
          .select('callee_id')
          .as('x'),
      )
      .groupBy('callee_id')
      .select('callee_id')
      .count({ n: '*' }),
    isHost(db('gift_sends'), 'host_id').where('created_at', '>=', since).groupBy('host_id').select('host_id').sum({ c: 'price_coins' }),
  ]);

  const rating = byKey(ratings, 'host_id', (r) => (num(r.s) + PRIOR * PRIOR_WEIGHT) / (num(r.n) + PRIOR_WEIGHT));
  const callRow = byKey(calls, 'callee_id', (r) => r);
  const repeatBy = byKey(repeat, 'callee_id', (r) => num(r.n));
  const giftBy = byKey(gifts, 'host_id', (r) => num(r.c));
  const raw = hosts.map((h) => {
    const c = callRow.get(h.id);
    return {
      h,
      rating: ((rating.get(h.id) ?? PRIOR) - 1) / 4,
      minutes: num(c?.minutes),
      repeat: repeatBy.get(h.id) ?? 0,
      calls: num(c?.answered),
      gifts: giftBy.get(h.id) ?? 0,
      accept: num(c?.offered) > 0 ? num(c.accepted) / num(c.offered) : 0,
    };
  });
  const max = {};
  for (const k of ['minutes', 'repeat', 'calls', 'gifts']) max[k] = Math.max(0, ...raw.map((r) => r[k]));
  const scaled = (r, k) => (max[k] > 0 ? r[k] / max[k] : 0);

  let changed = 0;
  for (const r of raw) {
    const score =
      WEIGHTS.rating * r.rating +
      WEIGHTS.minutes * scaled(r, 'minutes') +
      WEIGHTS.repeat * scaled(r, 'repeat') +
      WEIGHTS.calls * scaled(r, 'calls') +
      WEIGHTS.gifts * scaled(r, 'gifts') +
      WEIGHTS.accept * r.accept +
      Math.min(20, r.h.boost ?? 0);
    const rounded = Math.round(score * 100) / 100;
    if (Math.abs(Number(r.h.popularity_score) - rounded) >= 0.005) {
      await db('users').where({ id: r.h.id }).update({ popularity_score: rounded });
      changed += 1;
    }
  }
  return changed;
}

const SPENT = ['call_charge', 'room_entry', 'gift'];
const EARNED = ['call_earn', 'room_entry_earn', 'gift_earn'];

export async function recomputeLevels() {
  const [spent, earned] = await Promise.all([
    db('wallet_ledger').where({ direction: 'debit', status: 'success' }).whereIn('type', SPENT).groupBy('user_id').select('user_id').sum({ c: 'coins' }),
    db('earnings_ledger').where({ direction: 'credit' }).whereIn('type', EARNED).groupBy('user_id').select('user_id').sum({ c: 'coins' }),
  ]);
  const coins = new Map();
  for (const r of [...spent, ...earned]) coins.set(r.user_id, (coins.get(r.user_id) ?? 0) + num(r.c));
  const levels = new Map([...coins].map(([id, c]) => [id, levelFor(c)]));
  // Accounts whose level changes: a new level, or a level with no coins behind it any more.
  const current = await db('users').where('level', '>', 0).orWhereIn('id', [...levels].filter(([, l]) => l > 0).map(([id]) => id)).select('id', 'level');
  const byLevel = new Map();
  for (const u of current) {
    const next = levels.get(u.id) ?? 0;
    if (next !== u.level) byLevel.set(next, [...(byLevel.get(next) ?? []), u.id]);
  }
  let changed = 0;
  for (const [level, ids] of byLevel) {
    for (let i = 0; i < ids.length; i += 500) changed += await db('users').whereIn('id', ids.slice(i, i + 500)).update({ level });
  }
  return changed;
}

export async function recomputeRanking(now = new Date()) {
  return { hosts: await recomputePopularity(now), levels: await recomputeLevels() };
}
