// Stage seats in a voice room: roomStageSeats of them, numbered from 0. The host is not on a seat.
// A listener asks for a seat (any, or a chosen one) and the host approves, or the host puts a
// listener on a seat directly. Someone on a seat is a speaker: POST /rooms/:id/rtc then gives a
// publisher token. Leaving the seat, being removed from it, leaving the room or the room ending
// frees it. The host can lock an empty seat, and mute a speaker (who then cannot unmute).
// A seat row exists only while the seat has someone on it or is locked.
// Every change locks the room row first, then accounts (the same order as joins and gifts).
import { db } from '../db/knex.js';
import { notFound, forbidden, invalidState } from '../lib/errors.js';
import { z, parse } from '../lib/validate.js';
import { parseId, toId } from '../lib/ids.js';
import { withTx } from '../lib/tx.js';
import { getSettings } from './settings.js';
import { lockUser } from './wallet.js';
import { peer, loadUsers, iso } from './serializers.js';
import { emitToVoiceRoom, emitToUser } from './realtime.js';
import { roomIdFrom, hostRoom, roomMember, currentParticipation } from './roomCommon.js';

// Coins of gifts each of these accounts received in this room.
export async function giftCoinsTo(q, roomId, userIds) {
  if (!userIds.length) return new Map();
  const rows = await q('gift_sends').where({ room_id: roomId }).whereIn('host_id', userIds).groupBy('host_id').select('host_id').sum({ c: 'price_coins' });
  return new Map(rows.map((r) => [r.host_id, Number(r.c)]));
}

// The biggest senders of gifts in this room, most coins first.
export async function topGifters(q, roomId, limit = 3) {
  const rows = await q('gift_sends')
    .where({ room_id: roomId })
    .groupBy('sender_id')
    .select('sender_id')
    .sum({ c: 'price_coins' })
    .orderByRaw('SUM(price_coins) DESC, MIN(id) ASC')
    .limit(limit);
  const users = await loadUsers(q, rows.map((r) => r.sender_id));
  return rows.filter((r) => users.has(r.sender_id)).map((r) => ({ user: peer(users.get(r.sender_id)), coins: Number(r.c) }));
}

export async function seatList(q, roomId, settings) {
  const n = (settings ?? (await getSettings(q))).roomStageSeats;
  const rows = await q('room_seats').where({ room_id: roomId }).where('seat_index', '<', n);
  const userIds = rows.map((r) => r.user_id).filter(Boolean);
  const [users, coins] = await Promise.all([loadUsers(q, userIds), giftCoinsTo(q, roomId, userIds)]);
  const byIndex = new Map(rows.map((r) => [r.seat_index, r]));
  return Array.from({ length: n }, (_, index) => {
    const r = byIndex.get(index);
    const u = r?.user_id ? users.get(r.user_id) : null;
    return {
      index,
      user: u ? peer(u) : null,
      muted: !!(u && r.muted),
      mutedByHost: !!(u && r.muted_by_host),
      locked: !!r?.locked,
      giftCoins: u ? (coins.get(u.id) ?? 0) : 0,
    };
  });
}

// Seat requests waiting for the host, oldest first. Only the host sees them.
export async function seatRequests(q, roomId) {
  const rows = await q('room_seat_requests as s')
    .join('room_participants as p', function () {
      this.on('p.room_id', 's.room_id').andOn('p.user_id', 's.user_id');
    })
    .where('s.room_id', roomId)
    .whereNull('p.left_at')
    .orderBy([{ column: 's.created_at' }, { column: 's.id' }])
    .select('s.user_id', 's.seat_index', 's.created_at');
  const users = await loadUsers(q, rows.map((r) => r.user_id));
  return rows.filter((r) => users.has(r.user_id)).map((r) => requestView(r, users.get(r.user_id)));
}

const requestView = (r, u) => ({ user: peer(u), seat: r.seat_index ?? null, createdAt: iso(r.created_at) });

export const seatOf = (q, roomId, userId) => q('room_seats').where({ room_id: roomId, user_id: userId }).first();

export async function myRequest(q, roomId, userId) {
  const r = await q('room_seat_requests').where({ room_id: roomId, user_id: userId }).first();
  return r ? { seat: r.seat_index ?? null, createdAt: iso(r.created_at) } : null;
}

export async function announceSeats(roomId, settings) {
  const seats = await seatList(db, roomId, settings);
  emitToVoiceRoom(roomId, 'room.seats', { roomId: toId('room', roomId), seats });
  return seats;
}

// ---------- Freeing seats ----------

// The account leaves its seats and drops its seat requests (in the given rooms, or all).
// Returns the rooms where a seat was freed and those where a request was dropped.
export async function releaseStage(trx, userId, roomIds = null) {
  const seats = trx('room_seats').where({ user_id: userId });
  const requests = trx('room_seat_requests').where({ user_id: userId });
  if (roomIds) {
    seats.whereIn('room_id', roomIds);
    requests.whereIn('room_id', roomIds);
  }
  const [seatRooms, requestRooms] = await Promise.all([seats.clone().pluck('room_id'), requests.clone().pluck('room_id')]);
  if (seatRooms.length) await trx('room_seats').where({ user_id: userId }).whereIn('room_id', seatRooms).del();
  if (requestRooms.length) await trx('room_seat_requests').where({ user_id: userId }).whereIn('room_id', requestRooms).del();
  return { seatRooms, requestRooms };
}

// After releaseStage: room.seats to each room, room.seat_request_cancelled to each host.
export async function announceRelease(userId, { seatRooms = [], requestRooms = [] } = {}) {
  if (!seatRooms.length && !requestRooms.length) return;
  const settings = await getSettings();
  for (const roomId of seatRooms) await announceSeats(roomId, settings);
  if (requestRooms.length) {
    const rooms = await db('rooms').whereIn('id', requestRooms).select('id', 'host_id');
    for (const r of rooms) requestCancelled(r.host_id, r.id, userId);
  }
}

const requestCancelled = (hostId, roomId, userId) =>
  emitToUser(hostId, 'room.seat_request_cancelled', { roomId: toId('room', roomId), userId: toId('usr', userId) });

export async function clearStage(trx, roomId) {
  await trx('room_seats').where({ room_id: roomId }).del();
  await trx('room_seat_requests').where({ room_id: roomId }).del();
}

// roomStageSeats went down: people on the seats that are gone leave them, and requests for them
// become "any seat". Every live room gets room.seats (the number of seats changed).
export async function resizeStages(settings) {
  const n = settings.roomStageSeats;
  const live = await db('rooms').where({ status: 'live' }).pluck('id');
  if (live.length) {
    await db('room_seats').whereIn('room_id', live).where('seat_index', '>=', n).del();
    await db('room_seat_requests').whereIn('room_id', live).where('seat_index', '>=', n).update({ seat_index: null });
  }
  for (const roomId of live) await announceSeats(roomId, settings);
  return live.length;
}

// ---------- Actions ----------

const seatField = z.number('seat must be a number').int('seat must be a whole number').min(0, 'seat must be 0 or more');

function checkIndex(index, settings) {
  if (!Number.isInteger(index) || index < 0 || index >= settings.roomStageSeats) throw notFound('Seat not found');
  return index;
}

function seatFromParam(param, settings) {
  return checkIndex(/^\d{1,3}$/.test(String(param)) ? Number(param) : -1, settings);
}

// A free, unlocked seat: the one asked for (strict: it must be free), or the first free one.
async function pickSeat(trx, roomId, settings, wanted, strict) {
  const rows = await trx('room_seats').where({ room_id: roomId }).where('seat_index', '<', settings.roomStageSeats);
  const used = new Map(rows.map((r) => [r.seat_index, r]));
  if (wanted !== null && wanted !== undefined) {
    checkIndex(wanted, settings);
    const r = used.get(wanted);
    if (!r) return wanted;
    if (strict) throw invalidState(r.locked ? 'This seat is locked' : 'This seat is taken');
  }
  for (let i = 0; i < settings.roomStageSeats; i += 1) if (!used.has(i)) return i;
  throw invalidState('All seats are taken');
}

async function takeSeat(trx, roomId, index, userId) {
  await trx('room_seats')
    .insert({ room_id: roomId, seat_index: index, user_id: userId, muted: false, muted_by_host: false, locked: false })
    .onConflict(['room_id', 'seat_index'])
    .merge({ user_id: userId, muted: false, muted_by_host: false, locked: false });
  await trx('room_seat_requests').where({ room_id: roomId, user_id: userId }).del();
}

async function hostView(roomId, settings) {
  return { seats: await seatList(db, roomId, settings), seatRequests: await seatRequests(db, roomId) };
}

// POST /rooms/:id/seats/request { seat? }. Asking again replaces the earlier request.
export async function requestSeat(user, idParam, body) {
  const roomId = roomIdFrom(idParam);
  const { seat } = parse(z.object({ seat: seatField.nullable().optional() }), body ?? {});
  const settings = await getSettings();
  const { hostId, request } = await withTx(async (trx) => {
    const { room, isHost } = await roomMember(trx, user, roomId, { lock: true });
    if (isHost) throw invalidState('The host does not need a seat');
    await lockUser(trx, user.id);
    if (await seatOf(trx, roomId, user.id)) throw invalidState('You already have a seat');
    const wanted = seat ?? null;
    if (wanted !== null) await pickSeat(trx, roomId, settings, wanted, true);
    const now = new Date();
    await trx('room_seat_requests')
      .insert({ room_id: roomId, user_id: user.id, seat_index: wanted, created_at: now })
      .onConflict(['room_id', 'user_id'])
      .merge({ seat_index: wanted });
    const row = await trx('room_seat_requests').where({ room_id: roomId, user_id: user.id }).first();
    return { hostId: room.host_id, request: row };
  });
  const me = await db('users').where({ id: user.id }).first();
  emitToUser(hostId, 'room.seat_request', { roomId: toId('room', roomId), request: requestView(request, me) });
  return { seats: await seatList(db, roomId, settings), myRequest: { seat: request.seat_index ?? null, createdAt: iso(request.created_at) } };
}

// POST /rooms/:id/seats/request/cancel
export async function cancelSeatRequest(user, idParam) {
  const roomId = roomIdFrom(idParam);
  const room = await db('rooms').where({ id: roomId }).first('id', 'host_id');
  if (!room) throw notFound('Room not found');
  const n = await db('room_seat_requests').where({ room_id: roomId, user_id: user.id }).del();
  if (n) requestCancelled(room.host_id, roomId, user.id);
  return { seats: await seatList(db, roomId), myRequest: null };
}

// POST /rooms/:id/seats/approve { userId, seat? }: the host puts a listener on a seat, with or
// without a request (an invite). Seat: the one given, else the one requested if still free, else
// the first free one.
export async function approveSeat(user, idParam, body) {
  const roomId = roomIdFrom(idParam);
  const { userId, seat } = parse(z.object({ userId: z.string('userId is required').min(1, 'userId is required'), seat: seatField.nullable().optional() }), body);
  const target = parseId('usr', userId);
  if (!target) throw notFound('This user is not in the room');
  const settings = await getSettings();
  await withTx(async (trx) => {
    await hostRoom(trx, user, roomId, { live: true });
    if (target === user.id) throw invalidState('The host does not need a seat');
    await lockUser(trx, target);
    if (!(await currentParticipation(trx, roomId, target))) throw notFound('This user is not in the room');
    if (await seatOf(trx, roomId, target)) throw invalidState('This user already has a seat');
    const request = await trx('room_seat_requests').where({ room_id: roomId, user_id: target }).first();
    const index =
      seat !== null && seat !== undefined
        ? await pickSeat(trx, roomId, settings, seat, true)
        : await pickSeat(trx, roomId, settings, request?.seat_index ?? null, false);
    await takeSeat(trx, roomId, index, target);
  });
  await announceSeats(roomId, settings);
  return hostView(roomId, settings);
}

// POST /rooms/:id/seats/leave: back to listening. Also drops a waiting request.
export async function leaveSeat(user, idParam) {
  const roomId = roomIdFrom(idParam);
  const settings = await getSettings();
  const released = await withTx(async (trx) => {
    const room = await trx('rooms').where({ id: roomId }).forUpdate().first('id');
    if (!room) throw notFound('Room not found');
    return releaseStage(trx, user.id, [roomId]);
  });
  await announceRelease(user.id, released);
  return { seats: await seatList(db, roomId, settings), myRequest: null };
}

// POST /rooms/:id/seats/:seat/mute { muted }: the host mutes or unmutes a speaker; a speaker
// mutes or unmutes themselves, but cannot unmute after the host muted them.
// The app turns the microphone off for a muted seat.
export async function muteSeat(user, idParam, seatParam, body) {
  const roomId = roomIdFrom(idParam);
  const { muted } = parse(z.object({ muted: z.boolean('muted must be true or false') }), body);
  const settings = await getSettings();
  const index = seatFromParam(seatParam, settings);
  await withTx(async (trx) => {
    const { room, isHost } = await roomMember(trx, user, roomId, { lock: true });
    const row = await trx('room_seats').where({ room_id: room.id, seat_index: index }).first();
    if (!row?.user_id) throw invalidState('Nobody is on this seat');
    if (isHost) {
      await trx('room_seats').where({ room_id: room.id, seat_index: index }).update({ muted, muted_by_host: muted });
    } else if (row.user_id === user.id) {
      if (!muted && row.muted_by_host) throw forbidden('The host muted you');
      await trx('room_seats').where({ room_id: room.id, seat_index: index }).update({ muted });
    } else throw forbidden('Only the host or the speaker can do this');
  });
  return { seats: await announceSeats(roomId, settings) };
}

// POST /rooms/:id/seats/:seat/remove: the host takes a speaker off the seat (they keep listening).
export async function removeFromSeat(user, idParam, seatParam) {
  const roomId = roomIdFrom(idParam);
  const settings = await getSettings();
  const index = seatFromParam(seatParam, settings);
  await withTx(async (trx) => {
    await hostRoom(trx, user, roomId, { live: true });
    const row = await trx('room_seats').where({ room_id: roomId, seat_index: index }).first();
    if (!row?.user_id) throw invalidState('Nobody is on this seat');
    await trx('room_seats').where({ room_id: roomId, seat_index: index }).del();
  });
  await announceSeats(roomId, settings);
  return hostView(roomId, settings);
}

// POST /rooms/:id/seats/:seat/lock { locked }: only an empty seat can be locked.
export async function lockSeat(user, idParam, seatParam, body) {
  const roomId = roomIdFrom(idParam);
  const { locked } = parse(z.object({ locked: z.boolean('locked must be true or false') }), body);
  const settings = await getSettings();
  const index = seatFromParam(seatParam, settings);
  await withTx(async (trx) => {
    await hostRoom(trx, user, roomId, { live: true });
    const row = await trx('room_seats').where({ room_id: roomId, seat_index: index }).first();
    if (row?.user_id) throw invalidState('Remove the speaker from this seat first');
    if (locked) await trx('room_seats').insert({ room_id: roomId, seat_index: index, locked: true }).onConflict(['room_id', 'seat_index']).merge({ locked: true });
    else await trx('room_seats').where({ room_id: roomId, seat_index: index }).whereNull('user_id').del();
  });
  await announceSeats(roomId, settings);
  return hostView(roomId, settings);
}
