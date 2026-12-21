// One-to-one calls. The server owns the minutes and the coins:
//  - minute 1 is charged when the host accepts
//  - each next minute is charged at its start by the billing job
//  - if the caller cannot pay the next minute, the call ends with insufficient_coins
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import {
  validation,
  forbidden,
  notFound,
  insufficientCoins,
  userBlocked,
  hostNotApproved,
  alreadyInCall,
  hostUnavailable,
  invalidState,
} from '../lib/errors.js';
import { z, parse } from '../lib/validate.js';
import { parseId, toId } from '../lib/ids.js';
import { withTx } from '../lib/tx.js';
import { requireReady } from '../lib/guards.js';
import { pageParams, finishPage, cursorId } from '../lib/pagination.js';
import { getSettings, rateFor } from './settings.js';
import { lockUser, chargeCallMinute } from './wallet.js';
import { recomputeAvailability } from './availability.js';
import { isBlockedEitherWay } from './blocks.js';
import { peer, iso, loadUsers, hostFields, NO_MEDIA } from './serializers.js';
import { approvedMedia, mediaOf } from './hostMedia.js';
import { emitToUser } from './realtime.js';
import { pushToUser } from './push.js';
import { notifyUser } from './notifications.js';
import { rtcCredentials } from './rtc.js';

const OPEN = ['ringing', 'active'];

export async function hasOpenCall(q, userId) {
  const row = await q('calls')
    .whereIn('status', OPEN)
    .andWhere((b) => b.where('caller_id', userId).orWhere('callee_id', userId))
    .first('id');
  return !!row;
}

// The other person. A host also carries the host fields (rating, level...) and, from callViews,
// their approved photos and cover video.
function peerView(u, media) {
  if (!u) return null;
  return u.host_verification === 'approved' ? { ...peer(u), ...hostFields(u), ...(media ?? NO_MEDIA) } : peer(u);
}

export function serializeCall(c, viewerId, peerUser, now = new Date(), media = null) {
  const started = c.started_at ? new Date(c.started_at) : null;
  const ended = c.ended_at ? new Date(c.ended_at) : null;
  const durationSeconds = started ? Math.max(0, Math.floor(((ended ?? now) - started) / 1000)) : 0;
  const o = {
    id: toId('call', c.id),
    type: c.type,
    status: c.status,
    ratePerMinute: c.rate_per_minute,
    callerId: toId('usr', c.caller_id),
    calleeId: toId('usr', c.callee_id),
    coinsCharged: c.coins_charged,
    peer: peerView(peerUser, media),
    durationSeconds,
    endReason: c.end_reason,
    startedAt: iso(c.started_at),
    endedAt: iso(c.ended_at),
    createdAt: iso(c.created_at),
  };
  if (viewerId === c.callee_id) o.hostEarnings = c.host_earned;
  return o;
}

const otherParty = (c, viewerId) => (c.caller_id === viewerId ? c.callee_id : c.caller_id);

export async function callViews(calls, viewerId) {
  const users = await loadUsers(db, calls.map((c) => otherParty(c, viewerId)));
  const media = await approvedMedia([...users.values()].filter((u) => u.host_verification === 'approved').map((u) => u.id));
  return calls.map((c) => {
    const other = otherParty(c, viewerId);
    return serializeCall(c, viewerId, users.get(other), new Date(), mediaOf(media, other));
  });
}

export async function callView(callId, viewerId) {
  const c = await db('calls').where({ id: callId }).first();
  return (await callViews([c], viewerId))[0];
}

// Agora connection details for one person in a call. Both sides talk, so both are publishers.
export function rtcFor(callId, userId, now = new Date()) {
  return rtcCredentials(toId('call', callId), toId('usr', userId), 'publisher', now);
}

async function emitCall(callId, event, to) {
  const c = await db('calls').where({ id: callId }).first();
  if (!c) return;
  const targets = to === 'both' ? [c.caller_id, c.callee_id] : [to === 'caller' ? c.caller_id : c.callee_id];
  for (const uid of targets) emitToUser(uid, event, (await callViews([c], uid))[0]);
}

async function emitLowBalance(callId) {
  const c = await db('calls').where({ id: callId }).first();
  if (!c || c.status !== 'active') return;
  const u = await db('users').where({ id: c.caller_id }).first('coin_balance');
  emitToUser(c.caller_id, 'call.low_balance', {
    callId: toId('call', c.id),
    coinBalance: u.coin_balance,
    ratePerMinute: c.rate_per_minute,
    endsAt: iso(c.next_charge_at),
  });
}

async function finishCall(trx, call, status, endReason, now = new Date()) {
  await trx('calls')
    .where({ id: call.id })
    .update({ status, end_reason: endReason, ended_at: now, next_charge_at: null });
  await recomputeAvailability(trx, call.caller_id);
  await recomputeAvailability(trx, call.callee_id);
}

const lockCall = (trx, id) => trx('calls').where({ id }).forUpdate().first();

// The host hears about a direct call they did not pick up: it rang out, or the caller hung up
// while it rang. Kept in the notification list ("call.missed") and pushed. Never throws.
async function tellMissed(callId) {
  try {
    const c = await db('calls').where({ id: callId }).first();
    if (!c || c.source !== 'direct' || c.started_at || !['missed', 'cancelled'].includes(c.status)) return;
    const caller = await db('users').where({ id: c.caller_id }).first('display_name');
    await notifyUser(c.callee_id, {
      title: c.type === 'video' ? 'Missed video call' : 'Missed voice call',
      body: `${caller?.display_name || 'Someone'} tried to call you`,
      data: { type: 'call.missed', callId: toId('call', c.id), callType: c.type, userId: toId('usr', c.caller_id) },
    });
  } catch (err) {
    console.error('[calls] missed-call notice failed:', err.message);
  }
}

function callIdFrom(param) {
  const id = parseId('call', param);
  if (!id) throw notFound('Call not found');
  return id;
}

// ---------- Caller ----------

const startSchema = z.object({
  calleeId: z.string().min(1, 'calleeId is required'),
  type: z.enum(['voice', 'video'], 'type must be voice or video'),
});

export async function startCall(user, body) {
  const { calleeId, type } = parse(startSchema, body);
  const calleeNum = parseId('usr', calleeId);
  if (!calleeNum) throw validation('calleeId is invalid');
  if (calleeNum === user.id) throw validation('You cannot call yourself');
  requireReady(user);

  const settings = await getSettings();
  const rate = rateFor(settings, type);
  const callId = await withTx(async (trx) => {
    // Lock both accounts in id order so two calls never deadlock each other.
    const [lo, hi] = user.id < calleeNum ? [user.id, calleeNum] : [calleeNum, user.id];
    const first = await lockUser(trx, lo);
    const second = await lockUser(trx, hi);
    const caller = lo === user.id ? first : second;
    const callee = lo === user.id ? second : first;

    if (!callee) throw notFound('User not found');
    if (callee.host_verification !== 'approved') throw hostNotApproved('This user is not an approved host');
    if (await isBlockedEitherWay(trx, user.id, calleeNum)) throw userBlocked();
    if (await hasOpenCall(trx, user.id)) throw alreadyInCall();
    if (callee.status !== 'active' || callee.availability !== 'online' || (await hasOpenCall(trx, calleeNum))) {
      throw hostUnavailable();
    }
    if (caller.coin_balance < rate) throw insufficientCoins();

    const [id] = await trx('calls').insert({
      caller_id: user.id,
      callee_id: calleeNum,
      type,
      source: 'direct',
      status: 'ringing',
      rate_per_minute: rate,
      host_share_percent: settings.hostSharePercent,
      created_at: new Date(),
    });
    await recomputeAvailability(trx, calleeNum);
    await recomputeAvailability(trx, user.id);
    return id;
  });

  await emitCall(callId, 'call.incoming', 'callee');
  pushToUser(calleeNum, {
    title: type === 'video' ? 'Incoming video call' : 'Incoming voice call',
    body: `${user.display_name} is calling you`,
    data: { type: 'call.incoming', callId: toId('call', callId), callType: type },
    // Useless once the call stopped ringing.
    ttlSeconds: env.ringTimeoutSeconds,
  });
  return callView(callId, user.id);
}

export async function cancelCall(user, idParam) {
  const id = callIdFrom(idParam);
  await withTx(async (trx) => {
    const c = await lockCall(trx, id);
    if (!c) throw notFound('Call not found');
    if (c.caller_id !== user.id) throw forbidden('Only the caller can cancel');
    if (c.status !== 'ringing') throw invalidState('Only a ringing call can be cancelled');
    await finishCall(trx, c, 'cancelled', 'cancelled');
  });
  await emitCall(id, 'call.ended', 'both');
  await tellMissed(id);
  return callView(id, user.id);
}

// ---------- Host ----------

export async function acceptCall(user, idParam) {
  const id = callIdFrom(idParam);
  const result = await withTx(async (trx) => {
    const c = await lockCall(trx, id);
    if (!c) throw notFound('Call not found');
    if (c.callee_id !== user.id) throw forbidden('Only the called host can accept');
    if (c.status !== 'ringing') throw invalidState('This call is no longer ringing');
    const now = new Date();
    if (now - new Date(c.created_at) > env.ringTimeoutSeconds * 1000) {
      await finishCall(trx, c, 'missed', 'missed', now);
      return { outcome: 'missed' };
    }
    const charge = await chargeCallMinute(trx, { ...c, started_at: now }, 1, now);
    if (!charge.ok) {
      await finishCall(trx, c, 'ended', 'insufficient_coins', now);
      return { outcome: 'insufficient' };
    }
    await trx('calls').where({ id }).update({ status: 'active', started_at: now });
    return { outcome: 'active', lowBalance: charge.balance < c.rate_per_minute };
  });

  if (result.outcome === 'missed') {
    await emitCall(id, 'call.ended', 'both');
    await tellMissed(id);
    throw invalidState('This call is no longer ringing');
  }
  if (result.outcome === 'insufficient') {
    await emitCall(id, 'call.ended', 'both');
    throw insufficientCoins('The caller does not have enough coins');
  }
  await emitCall(id, 'call.accepted', 'caller');
  if (result.lowBalance) await emitLowBalance(id);
  return callView(id, user.id);
}

export async function rejectCall(user, idParam) {
  const id = callIdFrom(idParam);
  await withTx(async (trx) => {
    const c = await lockCall(trx, id);
    if (!c) throw notFound('Call not found');
    if (c.callee_id !== user.id) throw forbidden('Only the called host can reject');
    if (c.status !== 'ringing') throw invalidState('This call is no longer ringing');
    await finishCall(trx, c, 'rejected', 'rejected');
  });
  await emitCall(id, 'call.rejected', 'caller');
  return callView(id, user.id);
}

// ---------- Either side ----------

// Hang up from either side, in any state, so the app's cut button never leaves a call open:
// active -> ended (hangup); ringing -> the caller cancels, the host rejects;
// already over -> the call as it is, nothing changes.
export async function endCall(user, idParam) {
  const id = callIdFrom(idParam);
  const event = await withTx(async (trx) => {
    const c = await lockCall(trx, id);
    if (!c) throw notFound('Call not found');
    if (c.caller_id !== user.id && c.callee_id !== user.id) throw forbidden('You are not part of this call');
    if (c.status === 'active') {
      await finishCall(trx, c, 'ended', 'hangup');
      return ['call.ended', 'both'];
    }
    if (c.status !== 'ringing') return null;
    if (c.caller_id === user.id) {
      await finishCall(trx, c, 'cancelled', 'cancelled');
      return ['call.ended', 'both', true];
    }
    await finishCall(trx, c, 'rejected', 'rejected');
    return ['call.rejected', 'caller'];
  });
  if (event) await emitCall(id, event[0], event[1]);
  if (event?.[2]) await tellMissed(id);
  return callView(id, user.id);
}

// The ringing or active call of this account (there is at most one), or null.
export async function currentCall(userId) {
  const c = await db('calls')
    .whereIn('status', OPEN)
    .andWhere((b) => b.where('caller_id', userId).orWhere('callee_id', userId))
    .orderBy('id', 'desc')
    .first();
  return c ? (await callViews([c], userId))[0] : null;
}

async function participantCall(user, idParam) {
  const id = callIdFrom(idParam);
  const c = await db('calls').where({ id }).first();
  if (!c) throw notFound('Call not found');
  if (c.caller_id !== user.id && c.callee_id !== user.id) throw forbidden('You are not part of this call');
  return c;
}

export async function getCall(user, idParam) {
  const c = await participantCall(user, idParam);
  return (await callViews([c], user.id))[0];
}

export async function callRtc(user, idParam) {
  const c = await participantCall(user, idParam);
  if (c.status !== 'active') throw invalidState('The call is not active');
  return rtcFor(c.id, user.id);
}

export async function listCalls(user, query) {
  const { limit, cursor } = pageParams(query, { defaultLimit: 20, maxLimit: 50 });
  const q = db('calls').where((b) => b.where('caller_id', user.id).orWhere('callee_id', user.id));
  const before = cursorId(cursor);
  if (before) q.where('id', '<', before);
  const rows = await q.orderBy('id', 'desc').limit(limit + 1);
  const page = finishPage(rows, limit, (c) => ({ id: c.id }));
  return { items: await callViews(page.items, user.id), nextCursor: page.nextCursor };
}

// ---------- System (jobs, disconnects, admin) ----------

// Ends an open call without a user action. Ringing calls become cancelled, active calls end with `reason`.
// Ends an open call from the server side. inTx(trx, call) runs in the same transaction (admin audit).
// Returns false when the call is not ringing or active any more.
export async function forceEndCall(callId, reason = 'hangup', { inTx } = {}) {
  const ended = await withTx(async (trx) => {
    const c = await lockCall(trx, callId);
    if (!c || !OPEN.includes(c.status)) return false;
    if (c.status === 'ringing') await finishCall(trx, c, 'cancelled', 'cancelled');
    else await finishCall(trx, c, 'ended', reason);
    if (inTx) await inTx(trx, c);
    return true;
  });
  if (ended) await emitCall(callId, 'call.ended', 'both');
  return ended;
}

export async function openCallIdsFor(userId) {
  const rows = await db('calls')
    .whereIn('status', OPEN)
    .andWhere((b) => b.where('caller_id', userId).orWhere('callee_id', userId))
    .select('id', 'status', 'caller_id');
  return rows;
}

export async function ringTimeoutTick() {
  const cutoff = new Date(Date.now() - env.ringTimeoutSeconds * 1000);
  const rows = await db('calls').where('status', 'ringing').andWhere('created_at', '<=', cutoff).select('id').limit(100);
  for (const { id } of rows) {
    const missed = await withTx(async (trx) => {
      const c = await lockCall(trx, id);
      if (!c || c.status !== 'ringing') return false;
      await finishCall(trx, c, 'missed', 'missed');
      return true;
    });
    if (missed) {
      await emitCall(id, 'call.ended', 'both');
      await tellMissed(id);
    }
  }
}

export async function billingTick() {
  const rows = await db('calls')
    .where('status', 'active')
    .andWhere('next_charge_at', '<=', new Date())
    .select('id')
    .limit(200);
  for (const { id } of rows) {
    try {
      const outcome = await withTx(async (trx) => {
        const c = await lockCall(trx, id);
        const now = new Date();
        if (!c || c.status !== 'active' || !c.next_charge_at || new Date(c.next_charge_at) > now) return null;
        const charge = await chargeCallMinute(trx, c, c.minutes_charged + 1, now);
        if (!charge.ok) {
          await finishCall(trx, c, 'ended', 'insufficient_coins', now);
          return 'ended';
        }
        return charge.balance < c.rate_per_minute ? 'low' : 'charged';
      });
      if (outcome === 'ended') await emitCall(id, 'call.ended', 'both');
      if (outcome === 'low') await emitLowBalance(id);
    } catch (err) {
      console.error(`[billing] call ${id}`, err);
    }
  }
}
