import { db } from '../../db/knex.js';
import { env } from '../../config/env.js';
import { validation } from '../../lib/errors.js';
import { periodStarts } from '../../lib/time.js';

const PERIODS = Object.freeze([7, 30, 90]);
const DAY_MS = 86_400_000;
const EARN_TYPES = ['call_earn', 'room_entry_earn', 'gift_earn'];
const SERIES_KEYS = Object.freeze([
  'newUsers',
  'revenueInr',
  'paidOrders',
  'coinsPurchased',
  'coinsSpent',
  'hostEarnings',
  'platformCoins',
  'calls',
  'callsConnected',
  'callMinutes',
]);

const n = (v) => Number(v ?? 0);

// Local calendar day (REPORTING_UTC_OFFSET_MINUTES, 330 = IST) of a UTC DATETIME column.
const dayOf = (col) =>
  db.raw("DATE_FORMAT(DATE_ADD(??, INTERVAL ? MINUTE), '%Y-%m-%d') as d", [col, env.reportingUtcOffsetMinutes]);

async function byDay(query, col, from, sums) {
  const rows = await query.where(col, '>=', from).select(dayOf(col), ...sums).groupBy('d');
  return new Map(rows.map((r) => [r.d, r]));
}

async function totals(now) {
  const [u] = await db('users').select(
    // Deleted accounts are not counted as users or hosts.
    db.raw("SUM(status <> 'deleted') as users"),
    db.raw("SUM(host_verification = 'approved' AND status <> 'deleted') as hosts"),
    db.raw('SUM(vip_expires_at > ?) as vip', [now]),
    db.raw("SUM(status = 'suspended') as suspended"),
    db.raw("SUM(status = 'blocked') as blocked"),
    db.raw("SUM(host_verification = 'approved' AND status = 'active' AND availability = 'online') as online"),
    db.raw("SUM(host_verification = 'approved' AND status = 'active' AND availability = 'busy') as busy"),
    db.raw("SUM(host_verification = 'pending') as kyc"),
  );
  return u;
}

// GET /admin/dashboard?days=7|30|90
export async function dashboard(query) {
  const days = query.days === undefined || query.days === '' ? 7 : Number(query.days);
  if (!PERIODS.includes(days)) throw validation('days must be 7, 30 or 90');

  const now = new Date();
  const offsetMs = env.reportingUtcOffsetMinutes * 60_000;
  const { dayStart } = periodStarts(now, env.reportingUtcOffsetMinutes);
  const from = new Date(dayStart.getTime() - (days - 1) * DAY_MS);

  const [u, calls, rooms, listeners, searching, payouts, reports, users, orders, spent, earned, made, minutes] =
    await Promise.all([
      totals(now),
      db('calls').whereIn('status', ['ringing', 'active']).select('status').count({ c: '*' }).groupBy('status'),
      db('rooms').where({ status: 'live' }).count({ c: '*' }).first(),
      db('room_participants as p').join('rooms as r', 'r.id', 'p.room_id').where('r.status', 'live').whereNull('p.left_at').count({ c: '*' }).first(),
      db('match_searches').whereIn('status', ['searching', 'offered']).count({ c: '*' }).first(),
      db('payout_requests').where({ status: 'pending' }).select(db.raw('COUNT(*) as c'), db.raw('SUM(coins) as coins')).first(),
      db('reports').where({ status: 'open' }).count({ c: '*' }).first(),
      byDay(db('users'), 'created_at', from, [db.raw('COUNT(*) as newUsers')]),
      byDay(db('payment_orders').where({ status: 'paid' }), 'paid_at', from, [
        db.raw('SUM(amount_inr) as revenueInr'),
        db.raw('COUNT(*) as paidOrders'),
        db.raw("SUM(CASE WHEN purpose = 'coins' THEN coins ELSE 0 END) as coinsPurchased"),
      ]),
      byDay(db('wallet_ledger').where({ direction: 'debit', status: 'success' }), 'created_at', from, [db.raw('SUM(coins) as coinsSpent')]),
      byDay(db('earnings_ledger').where({ direction: 'credit' }).whereIn('type', EARN_TYPES), 'created_at', from, [
        db.raw('SUM(coins) as hostEarnings'),
      ]),
      byDay(db('calls'), 'created_at', from, [db.raw('COUNT(*) as calls'), db.raw('SUM(started_at IS NOT NULL) as callsConnected')]),
      byDay(db('call_charges'), 'created_at', from, [db.raw('COUNT(*) as callMinutes')]),
    ]);

  const series = [];
  for (let i = 0; i < days; i++) {
    const date = new Date(from.getTime() + offsetMs + i * DAY_MS).toISOString().slice(0, 10);
    const coinsSpent = n(spent.get(date)?.coinsSpent);
    const hostEarnings = n(earned.get(date)?.hostEarnings);
    series.push({
      date,
      newUsers: n(users.get(date)?.newUsers),
      revenueInr: n(orders.get(date)?.revenueInr),
      paidOrders: n(orders.get(date)?.paidOrders),
      coinsPurchased: n(orders.get(date)?.coinsPurchased),
      coinsSpent,
      hostEarnings,
      // Every coin spent is split between the host and the platform.
      platformCoins: Math.max(0, coinsSpent - hostEarnings),
      calls: n(made.get(date)?.calls),
      callsConnected: n(made.get(date)?.callsConnected),
      callMinutes: n(minutes.get(date)?.callMinutes),
    });
  }
  const sum = Object.fromEntries(SERIES_KEYS.map((k) => [k, series.reduce((a, d) => a + d[k], 0)]));
  const callCount = (status) => n(calls.find((c) => c.status === status)?.c);

  return {
    generatedAt: now.toISOString(),
    days,
    utcOffsetMinutes: env.reportingUtcOffsetMinutes,
    totals: {
      users: n(u.users),
      hosts: n(u.hosts),
      vipActive: n(u.vip),
      suspended: n(u.suspended),
      blocked: n(u.blocked),
    },
    live: {
      hostsOnline: n(u.online),
      hostsBusy: n(u.busy),
      activeCalls: callCount('active'),
      ringingCalls: callCount('ringing'),
      liveRooms: n(rooms?.c),
      roomListeners: n(listeners?.c),
      matchSearching: n(searching?.c),
    },
    pending: {
      kyc: n(u.kyc),
      payouts: n(payouts?.c),
      payoutCoins: n(payouts?.coins),
      reports: n(reports?.c),
    },
    today: series[series.length - 1],
    period: sum,
    series,
  };
}
