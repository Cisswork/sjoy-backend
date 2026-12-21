// Random video match. Simple rule-based queue:
//   start -> "searching" or an "offered" host. While searching, the app calls start again
//   every few seconds. accept -> an active video call (minute 1 charged), host gets match.accepted.
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { notFound, insufficientCoins, alreadyInCall, offerExpired, invalidState } from '../lib/errors.js';
import { z, parse } from '../lib/validate.js';
import { parseId, toId } from '../lib/ids.js';
import { withTx } from '../lib/tx.js';
import { requireReady } from '../lib/guards.js';
import { getSettings, rateFor } from './settings.js';
import { lockUser, chargeCallMinute } from './wallet.js';
import { recomputeAvailability } from './availability.js';
import { isBlockedEitherWay } from './blocks.js';
import { hasOpenCall, callViews, rtcFor } from './calls.js';
import { hostCard } from './hosts.js';
import { emitToUser } from './realtime.js';

const ACTIVE_SEARCH = ['searching', 'offered'];

// host: the full host object (photos, cover video, rating, level...), like the host list.
async function offerPayload(offer, host, rate, now) {
  return {
    status: 'offered',
    offerId: toId('off', offer.id),
    host: await hostCard(host),
    ratePerMinute: rate,
    expiresInSeconds: Math.max(0, Math.ceil((new Date(offer.expires_at) - now) / 1000)),
  };
}

const activeSearch = (trx, userId) =>
  trx('match_searches').where({ user_id: userId }).whereIn('status', ACTIVE_SEARCH).orderBy('id', 'desc').forUpdate().first();

// Picks a random eligible host and creates an offer. Eligible: approved, online, active,
// not blocked either way, not in a call, not offered in this search, no pending offer elsewhere.
async function findAndOffer(trx, userId, searchId, rate, now) {
  const tried = [userId];
  for (let attempt = 0; attempt < 3; attempt++) {
    const cand = await trx('users as u')
      .select('u.id')
      .where({ 'u.host_verification': 'approved', 'u.availability': 'online', 'u.status': 'active' })
      .whereNotIn('u.id', tried)
      .whereNotExists(function () {
        this.select(1)
          .from('blocks as b')
          .whereRaw('((b.blocker_id = ? AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = ?))', [userId, userId]);
      })
      .whereNotExists(function () {
        this.select(1)
          .from('match_offers as o')
          .whereRaw('o.host_id = u.id')
          .andWhere(function () {
            this.where('o.search_id', searchId).orWhere(function () {
              this.where('o.status', 'offered').andWhere('o.expires_at', '>', now);
            });
          });
      })
      .whereNotExists(function () {
        this.select(1)
          .from('calls as c')
          .whereIn('c.status', ['ringing', 'active'])
          .andWhere(function () {
            this.whereRaw('c.caller_id = u.id').orWhereRaw('c.callee_id = u.id');
          });
      })
      .orderByRaw('RAND()')
      .first();
    if (!cand) return null;
    tried.push(cand.id);

    // Re-check under a lock: another searcher may have taken this host meanwhile.
    // Both reads must be locking reads: under REPEATABLE READ a plain SELECT returns the
    // snapshot taken earlier in this transaction and would miss an offer committed since.
    const host = await lockUser(trx, cand.id);
    const pending = await trx('match_offers')
      .where({ host_id: host.id, status: 'offered' })
      .andWhere('expires_at', '>', now)
      .forUpdate()
      .first('id');
    if (pending || host.availability !== 'online' || host.status !== 'active') continue;

    const expiresAt = new Date(now.getTime() + env.matchOfferSeconds * 1000);
    const [offerId] = await trx('match_offers').insert({
      search_id: searchId,
      user_id: userId,
      host_id: host.id,
      status: 'offered',
      expires_at: expiresAt,
      created_at: now,
    });
    await trx('match_searches').where({ id: searchId }).update({ status: 'offered', updated_at: now });
    return offerPayload({ id: offerId, expires_at: expiresAt }, host, rate, now);
  }
  return null;
}

export async function startMatch(user) {
  requireReady(user);
  const rate = rateFor(await getSettings(), 'video');
  return withTx(async (trx) => {
    const me = await lockUser(trx, user.id);
    if (me.coin_balance < rate) throw insufficientCoins();
    if (await hasOpenCall(trx, user.id)) throw alreadyInCall();
    const now = new Date();

    let search = await activeSearch(trx, user.id);
    if (search?.status === 'offered') {
      const offer = await trx('match_offers')
        .where({ search_id: search.id, status: 'offered' })
        .orderBy('id', 'desc')
        .forUpdate()
        .first();
      if (offer && new Date(offer.expires_at) > now) {
        const host = await trx('users').where({ id: offer.host_id }).first();
        return offerPayload(offer, host, rate, now);
      }
      if (offer) await trx('match_offers').where({ id: offer.id }).update({ status: 'expired' });
      await trx('match_searches').where({ id: search.id }).update({ status: 'searching', updated_at: now });
    }
    if (!search) {
      const [id] = await trx('match_searches').insert({ user_id: user.id, status: 'searching', created_at: now, updated_at: now });
      search = { id };
    }
    return (await findAndOffer(trx, user.id, search.id, rate, now)) ?? { status: 'searching' };
  });
}

const offerSchema = z.object({ offerId: z.string().min(1, 'offerId is required') });

function offerIdFrom(body) {
  const { offerId } = parse(offerSchema, body);
  const id = parseId('off', offerId);
  if (!id) throw notFound('Offer not found');
  return id;
}

const ownOffer = async (trx, userId, id) => {
  const offer = await trx('match_offers').where({ id, user_id: userId }).forUpdate().first();
  if (!offer) throw notFound('Offer not found');
  return offer;
};

export async function acceptMatch(user, body) {
  const offerId = offerIdFrom(body);
  requireReady(user);
  const settings = await getSettings();
  const rate = rateFor(settings, 'video');

  const result = await withTx(async (trx) => {
    const offer = await ownOffer(trx, user.id, offerId);
    const now = new Date();
    if (offer.status !== 'offered' || new Date(offer.expires_at) <= now) throw offerExpired();

    const [lo, hi] = user.id < offer.host_id ? [user.id, offer.host_id] : [offer.host_id, user.id];
    const first = await lockUser(trx, lo);
    const second = await lockUser(trx, hi);
    const me = lo === user.id ? first : second;
    const host = lo === user.id ? second : first;

    const hostGone =
      host.status !== 'active' ||
      host.host_verification !== 'approved' ||
      host.availability !== 'online' ||
      (await hasOpenCall(trx, host.id)) ||
      (await isBlockedEitherWay(trx, me.id, host.id));
    if (hostGone) throw offerExpired('This host is no longer available');
    if (await hasOpenCall(trx, me.id)) throw alreadyInCall();
    if (me.coin_balance < rate) throw insufficientCoins();

    const call = {
      caller_id: me.id,
      callee_id: host.id,
      type: 'video',
      source: 'match',
      status: 'active',
      rate_per_minute: rate,
      host_share_percent: settings.hostSharePercent,
      created_at: now,
      started_at: now,
    };
    const [callId] = await trx('calls').insert(call);
    const charge = await chargeCallMinute(trx, { ...call, id: callId }, 1, now);
    if (!charge.ok) throw insufficientCoins();

    await trx('match_offers').where({ id: offer.id }).update({ status: 'accepted', call_id: callId });
    await trx('match_searches').where({ id: offer.search_id }).update({ status: 'matched', updated_at: now });
    await recomputeAvailability(trx, host.id);
    await recomputeAvailability(trx, me.id);
    return { callId, hostId: host.id, lowBalance: charge.balance < rate };
  });

  const c = await db('calls').where({ id: result.callId }).first();
  const [forHost] = await callViews([c], result.hostId);
  emitToUser(result.hostId, 'match.accepted', { call: forHost, rtc: rtcFor(c.id, result.hostId) });
  const [forMe] = await callViews([c], user.id);
  if (result.lowBalance) {
    emitToUser(user.id, 'call.low_balance', {
      callId: forMe.id,
      coinBalance: (await db('users').where({ id: user.id }).first('coin_balance')).coin_balance,
      ratePerMinute: c.rate_per_minute,
      endsAt: new Date(c.next_charge_at).toISOString(),
    });
  }
  return { ...forMe, rtc: rtcFor(c.id, user.id) };
}

export async function skipMatch(user, body) {
  const offerId = offerIdFrom(body);
  const rate = rateFor(await getSettings(), 'video');
  return withTx(async (trx) => {
    const offer = await ownOffer(trx, user.id, offerId);
    const search = await trx('match_searches').where({ id: offer.search_id }).forUpdate().first();
    if (!ACTIVE_SEARCH.includes(search.status)) throw invalidState('This search has ended. Start a new one.');
    const now = new Date();
    if (offer.status === 'offered') await trx('match_offers').where({ id: offer.id }).update({ status: 'skipped' });
    await trx('match_searches').where({ id: search.id }).update({ status: 'searching', updated_at: now });

    const me = await lockUser(trx, user.id);
    if (me.coin_balance < rate) throw insufficientCoins();
    return (await findAndOffer(trx, user.id, search.id, rate, now)) ?? { status: 'searching' };
  });
}

async function leaveSearch(trx, searchId) {
  await trx('match_offers').where({ search_id: searchId, status: 'offered' }).update({ status: 'cancelled' });
  await trx('match_searches').where({ id: searchId }).update({ status: 'left', updated_at: new Date() });
}

export async function declineMatch(user, body) {
  const offerId = offerIdFrom(body);
  await withTx(async (trx) => {
    const offer = await ownOffer(trx, user.id, offerId);
    if (offer.status === 'offered') await trx('match_offers').where({ id: offer.id }).update({ status: 'declined' });
    const search = await trx('match_searches').where({ id: offer.search_id }).forUpdate().first();
    if (ACTIVE_SEARCH.includes(search.status)) await leaveSearch(trx, search.id);
  });
  return { status: 'left' };
}

export async function cancelMatch(user) {
  await withTx(async (trx) => {
    const search = await activeSearch(trx, user.id);
    if (search) await leaveSearch(trx, search.id);
  });
  return { status: 'left' };
}

// Used when the user's socket is gone.
export async function cancelSearchesFor(userId) {
  await cancelMatch({ id: userId });
}
