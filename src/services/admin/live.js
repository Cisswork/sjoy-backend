// What is happening right now: open calls, live voice rooms, random-match searches.
// An admin can end a call or a room (abuse, a stuck call, a room breaking the rules).
import { db } from '../../db/knex.js';
import { invalidState, notFound } from '../../lib/errors.js';
import { z, parse } from '../../lib/validate.js';
import { parseId, toId, PREFIX } from '../../lib/ids.js';
import { loadUsers } from '../serializers.js';
import { forceEndCall } from '../calls.js';
import { forceEndRoom } from '../rooms.js';
import { adminCallSummary, adminRoom } from './serializers.js';
import { audit } from './audit.js';

const MAX_ROWS = 200;

// GET /admin/live
export async function liveNow() {
  const [calls, rooms, searching] = await Promise.all([
    db('calls').whereIn('status', ['ringing', 'active']).orderBy('id', 'asc').limit(MAX_ROWS),
    db('rooms').where({ status: 'live' }).orderBy('id', 'asc').limit(MAX_ROWS),
    db('match_searches').whereIn('status', ['searching', 'offered']).count({ n: '*' }).first(),
  ]);
  const roomIds = rooms.map((r) => r.id);
  const [listeners, gifts] = await Promise.all([
    roomIds.length
      ? db('room_participants').whereIn('room_id', roomIds).whereNull('left_at').groupBy('room_id').select('room_id').count({ n: '*' })
      : [],
    roomIds.length ? db('gift_sends').whereIn('room_id', roomIds).groupBy('room_id').select('room_id').sum({ coins: 'price_coins' }) : [],
  ]);
  const listenerMap = new Map(listeners.map((l) => [l.room_id, Number(l.n)]));
  const giftMap = new Map(gifts.map((g) => [g.room_id, Number(g.coins)]));
  const users = await loadUsers(db, [...calls.flatMap((c) => [c.caller_id, c.callee_id]), ...rooms.map((r) => r.host_id)]);
  return {
    calls: calls.map((c) => adminCallSummary(c, users)),
    rooms: rooms.map((r) => ({ ...adminRoom(r, users, listenerMap.get(r.id) ?? 0), giftCoins: giftMap.get(r.id) ?? 0 })),
    matchSearching: Number(searching?.n ?? 0),
    at: new Date().toISOString(),
  };
}

const endSchema = z.object({
  reason: z
    .string({ message: 'reason is required' })
    .trim()
    .min(3, 'Write a reason (at least 3 characters)')
    .max(300, 'reason can be at most 300 characters'),
});

// POST /admin/calls/:id/end. Active calls end with endReason "admin" (both apps get call.ended);
// a ringing call is cancelled. Minutes already charged stay charged.
export async function endCallByAdmin(ctx, idParam, body) {
  const id = parseId(PREFIX.call, idParam);
  if (!id) throw notFound('Call not found');
  const { reason } = parse(endSchema, body);
  if (!(await db('calls').where({ id }).first('id'))) throw notFound('Call not found');
  const ended = await forceEndCall(id, 'admin', {
    inTx: (trx, c) =>
      audit(trx, ctx, 'call.end', {
        targetType: 'call',
        targetId: id,
        details: {
          reason,
          caller: toId(PREFIX.user, c.caller_id),
          callee: toId(PREFIX.user, c.callee_id),
          was: c.status,
          coinsCharged: c.coins_charged,
        },
      }),
  });
  if (!ended) throw invalidState('This call has already ended');
  const c = await db('calls').where({ id }).first();
  return { call: adminCallSummary(c, await loadUsers(db, [c.caller_id, c.callee_id])) };
}

// POST /admin/rooms/:id/end. Everyone gets room.ended with reason "admin". No refund of entry fees.
export async function endRoomByAdmin(ctx, idParam, body) {
  const id = parseId(PREFIX.room, idParam);
  if (!id) throw notFound('Room not found');
  const { reason } = parse(endSchema, body);
  if (!(await db('rooms').where({ id }).first('id'))) throw notFound('Room not found');
  // Count before ending: ending the room takes everyone out.
  const inside = await db('room_participants').where({ room_id: id }).whereNull('left_at').count({ n: '*' }).first();
  const ended = await forceEndRoom(id, {
    reason: 'admin',
    inTx: (trx, room) =>
      audit(trx, ctx, 'room.end', {
        targetType: 'room',
        targetId: id,
        details: { reason, host: toId(PREFIX.user, room.host_id), name: room.name, listeners: Number(inside?.n ?? 0) },
      }),
  });
  if (!ended) throw invalidState('This room has already ended');
  const room = await db('rooms').where({ id }).first();
  return { room: adminRoom(room, await loadUsers(db, [room.host_id]), 0) };
}
