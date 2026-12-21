// Public voice rooms. The host speaks; listeners the host puts on a stage seat speak too
// (roomStage.js), the rest listen. Room chat is in roomChat.js.
// Paid rooms use the one global fee (roomEntryFeeCoins). Each join of a paid room charges once.
// With a listener limit (roomListenerLimit), the last roomVipSeats seats are only for VIP members
// (a non-VIP gets VIP_SEATS_ONLY when only those are free; anyone gets ROOM_FULL when none are).
// Rooms of a host blocked either way are hidden and cannot be joined.
// room.ended reason: host_ended (host or the host's account deletion), admin_closed (SJoy),
// host_left (host app offline for DISCONNECT_GRACE_SECONDS), empty (nobody listened ROOM_EMPTY_MINUTES).
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { validation, forbidden, notFound, alreadyInCall, roomEnded, invalidState, roomFull, vipSeatsOnly, userBlocked } from '../lib/errors.js';
import { z, parse } from '../lib/validate.js';
import { parseId, toId } from '../lib/ids.js';
import { withTx } from '../lib/tx.js';
import { requireReady } from '../lib/guards.js';
import { pageParams, finishPage, cursorId } from '../lib/pagination.js';
import { getSettings, roomFee, splitShare, roomSeatLimit, roomVipSeats } from './settings.js';
import { lockUser, debitCoins, creditEarnings } from './wallet.js';
import { recomputeAvailability } from './availability.js';
import { hasOpenCall } from './calls.js';
import { peer, loadUsers, isVipActive, iso } from './serializers.js';
import { isBlockedEitherWay } from './blocks.js';
import { emitToVoiceRoom, joinVoiceRoom, leaveVoiceRoom, closeVoiceRoom } from './realtime.js';
import { rtcCredentials } from './rtc.js';
import { roomIdFrom, lockRoom, currentParticipation, hostRoom, serializeGift, FULL_SCREEN_COINS } from './roomCommon.js';
import { seatList, seatRequests, topGifters, giftCoinsTo, seatOf, myRequest, releaseStage, announceRelease, clearStage, resizeStages } from './roomStage.js';
import { cleanText, addRoomEntry } from './roomChat.js';

export const NOTICE_MAX = 200;

function serializeRoom(room, host, listenerCount, settings) {
  const fee = roomFee(room, settings);
  return {
    id: toId('room', room.id),
    name: room.name,
    status: room.status,
    isPaid: fee > 0,
    entryFee: fee,
    listenerCount,
    // null: no limit. vipSeats of them are only for VIP members.
    listenerLimit: roomSeatLimit(settings, true),
    vipSeats: roomVipSeats(settings),
    // The host's pinned announcement, shown at the top of the room. null when none.
    notice: room.notice || null,
    // Stage seats (numbered 0 to seatCount - 1).
    seatCount: settings.roomStageSeats,
    host: peer(host),
    createdAt: iso(room.created_at),
    endedAt: iso(room.ended_at),
  };
}

// room.updated: the room's terms or notice changed (paid/free, fee, listener seats, stage seats, notice).
export function roomUpdate(room, settings) {
  const fee = roomFee(room, settings);
  return {
    roomId: toId('room', room.id),
    isPaid: fee > 0,
    entryFee: fee,
    listenerLimit: roomSeatLimit(settings, true),
    vipSeats: roomVipSeats(settings),
    notice: room.notice || null,
    seatCount: settings.roomStageSeats,
  };
}

const ROOM_SETTING_KEYS = ['roomEntryFeeCoins', 'roomListenerLimit', 'roomVipSeats', 'roomStageSeats'];

// After a settings change: tell every live room whose terms changed. A new fee only matters to
// paid rooms; the rest to all of them. Fewer stage seats also frees the seats that are gone.
export async function announceRoomSettings(before, after) {
  const changed = ROOM_SETTING_KEYS.filter((k) => before[k] !== after[k]);
  if (!changed.length) return 0;
  if (changed.includes('roomStageSeats')) await resizeStages(after);
  const q = db('rooms').where({ status: 'live' });
  if (!changed.some((k) => k !== 'roomEntryFeeCoins')) q.where({ is_paid: true });
  const rooms = await q.select('id', 'is_paid', 'notice');
  for (const room of rooms) emitToVoiceRoom(room.id, 'room.updated', roomUpdate(room, after));
  return rooms.length;
}

async function listenerCounts(q, roomIds) {
  if (!roomIds.length) return new Map();
  const rows = await q('room_participants')
    .whereIn('room_id', roomIds)
    .whereNull('left_at')
    .groupBy('room_id')
    .select('room_id')
    .count({ n: '*' });
  return new Map(rows.map((r) => [r.room_id, Number(r.n)]));
}

const listenerCount = async (q, roomId) => (await listenerCounts(q, [roomId])).get(roomId) ?? 0;

async function roomObject(roomId, q = db) {
  const room = await q('rooms').where({ id: roomId }).first();
  const host = await q('users').where({ id: room.host_id }).first();
  return serializeRoom(room, host, await listenerCount(q, roomId), await getSettings(q));
}

// The room as one viewer sees it. Listeners: VIP members first (VIP priority), then in the order
// they joined. seatRequests: only the host gets them (others get []). myRequest: the viewer's own
// waiting seat request, or null.
async function roomDetail(roomId, viewerId) {
  const settings = await getSettings();
  const room = await db('rooms').where({ id: roomId }).first();
  const isHost = room.host_id === viewerId;
  const [host, count, rows, seats, gifters, hostCoins, requests, mine] = await Promise.all([
    db('users').where({ id: room.host_id }).first(),
    listenerCount(db, roomId),
    db('room_participants as p')
      .join('users as u', 'u.id', 'p.user_id')
      .where('p.room_id', roomId)
      .whereNull('p.left_at')
      .orderBy([{ column: 'p.joined_at', order: 'asc' }, { column: 'p.id', order: 'asc' }])
      .select('u.*'),
    seatList(db, roomId, settings),
    topGifters(db, roomId),
    giftCoinsTo(db, roomId, [room.host_id]),
    isHost ? seatRequests(db, roomId) : [],
    isHost ? null : myRequest(db, roomId, viewerId),
  ]);
  const now = new Date();
  const listeners = [...rows.filter((u) => isVipActive(u, now)), ...rows.filter((u) => !isVipActive(u, now))];
  return {
    ...serializeRoom(room, host, count, settings),
    hostGiftCoins: hostCoins.get(room.host_id) ?? 0,
    seats,
    seatRequests: requests,
    myRequest: mine,
    topGifters: gifters,
    listeners: listeners.map((u) => peer(u)),
  };
}

// Rooms whose host and the viewer have not blocked each other.
const notBlockedHost = (viewerId) =>
  function () {
    this.select(1)
      .from('blocks as b')
      .whereRaw('((b.blocker_id = ? AND b.blocked_id = rooms.host_id) OR (b.blocker_id = rooms.host_id AND b.blocked_id = ?))', [
        viewerId,
        viewerId,
      ]);
  };

export async function listRooms(user, query) {
  const { limit, cursor } = pageParams(query, { defaultLimit: 20, maxLimit: 50 });
  const q = db('rooms').where({ status: 'live' }).whereNotExists(notBlockedHost(user.id));
  const before = cursorId(cursor);
  if (before) q.where('id', '<', before);
  const rows = await q.orderBy('id', 'desc').limit(limit + 1);
  const page = finishPage(rows, limit, (r) => ({ id: r.id }));
  const [hosts, counts, settings] = await Promise.all([
    loadUsers(db, page.items.map((r) => r.host_id)),
    listenerCounts(db, page.items.map((r) => r.id)),
    getSettings(),
  ]);
  return {
    items: page.items.map((r) => serializeRoom(r, hosts.get(r.host_id), counts.get(r.id) ?? 0, settings)),
    nextCursor: page.nextCursor,
  };
}

export async function getRoom(user, idParam) {
  const id = roomIdFrom(idParam);
  const room = await db('rooms').where({ id }).first('id', 'host_id', 'status');
  // Blocked either way looks the same as missing, like the host list.
  if (!room || (room.host_id !== user.id && (await isBlockedEitherWay(db, user.id, room.host_id)))) {
    throw notFound('Room not found');
  }
  if (room.status !== 'live') throw notFound('This room has ended');
  return roomDetail(id, user.id);
}

// ---------- Host ----------

const noticeField = z.string('notice must be text').trim().max(NOTICE_MAX, `notice can be at most ${NOTICE_MAX} characters`);

export async function createRoom(user, body) {
  const { name, notice } = parse(
    z.object({
      name: z.string().trim().min(1, 'Room name is required').max(32, 'Room name can be at most 32 characters'),
      notice: noticeField.nullable().optional(),
    }),
    body,
  );
  requireReady(user);
  const clean = notice ? cleanText(notice, await getSettings()) : null;
  const roomId = await withTx(async (trx) => {
    await lockUser(trx, user.id);
    if (await trx('rooms').where({ host_id: user.id, status: 'live' }).first('id')) {
      throw alreadyInCall('You already have a live room');
    }
    if (await hasOpenCall(trx, user.id)) throw alreadyInCall();
    const [id] = await trx('rooms').insert({ host_id: user.id, name, notice: clean, status: 'live', is_paid: false, created_at: new Date() });
    await recomputeAvailability(trx, user.id);
    return id;
  });
  joinVoiceRoom(user.id, roomId);
  return roomDetail(roomId, user.id);
}

// PATCH /rooms/:id { notice }: the host changes the pinned notice (null or "" clears it).
// Everyone in the room gets room.updated with the new notice.
export async function updateRoom(user, idParam, body) {
  const roomId = roomIdFrom(idParam);
  const { notice } = parse(z.object({ notice: noticeField.nullable() }), body);
  const settings = await getSettings();
  const clean = notice ? cleanText(notice, settings) : null;
  const room = await withTx(async (trx) => {
    const r = await hostRoom(trx, user, roomId, { live: true });
    await trx('rooms').where({ id: roomId }).update({ notice: clean });
    return { ...r, notice: clean };
  });
  emitToVoiceRoom(roomId, 'room.updated', roomUpdate(room, settings));
  return roomDetail(roomId, user.id);
}

export async function removeListener(user, idParam, userIdParam) {
  const roomId = roomIdFrom(idParam);
  const target = parseId('usr', userIdParam);
  if (!target) throw notFound('Listener not found');
  const { count, released } = await withTx(async (trx) => {
    const room = await hostRoom(trx, user, roomId);
    if (room.status !== 'live') throw roomEnded();
    await lockUser(trx, target);
    const p = await currentParticipation(trx, roomId, target);
    if (!p) throw notFound('This user is not in the room');
    await trx('room_participants').where({ id: p.id }).update({ left_at: new Date(), removed: true });
    return { released: await releaseStage(trx, target, [roomId]), count: await listenerCount(trx, roomId) };
  });
  const gone = await db('users').where({ id: target }).first();
  emitToVoiceRoom(roomId, 'room.listener_left', {
    roomId: toId('room', roomId),
    userId: toId('usr', target),
    user: gone ? peer(gone) : null,
    listenerCount: count,
    removed: true,
  });
  await announceRelease(target, released);
  leaveVoiceRoom(target, roomId);
  return { ok: true, listenerCount: count };
}

async function closeRoom(trx, room) {
  const now = new Date();
  await trx('rooms').where({ id: room.id }).update({ status: 'ended', ended_at: now });
  await trx('room_participants').where({ room_id: room.id }).whereNull('left_at').update({ left_at: now });
  await clearStage(trx, room.id);
  await recomputeAvailability(trx, room.host_id);
}

function announceEnded(roomId, reason) {
  emitToVoiceRoom(roomId, 'room.ended', { roomId: toId('room', roomId), reason });
  closeVoiceRoom(roomId);
}

// No refund of entry fees.
export async function endRoom(user, idParam) {
  const roomId = roomIdFrom(idParam);
  const changed = await withTx(async (trx) => {
    const room = await hostRoom(trx, user, roomId);
    if (room.status !== 'live') return false;
    await closeRoom(trx, room);
    return true;
  });
  if (changed) announceEnded(roomId, 'host_ended');
  return roomObject(roomId);
}

// ---------- Listener ----------

// Leaves the account's rooms (all, or all but one) and frees its seats there. Call with the
// account row locked. Returns what announceLeft needs.
async function leaveRoomsOf(trx, userId, exceptRoomId = null) {
  const q = trx('room_participants').where({ user_id: userId }).whereNull('left_at');
  if (exceptRoomId) q.whereNot('room_id', exceptRoomId);
  const rows = await q.select('id', 'room_id');
  const roomIds = [...new Set(rows.map((r) => r.room_id))];
  if (rows.length) await trx('room_participants').whereIn('id', rows.map((r) => r.id)).update({ left_at: new Date() });
  const released = roomIds.length ? await releaseStage(trx, userId, roomIds) : { seatRooms: [], requestRooms: [] };
  return { roomIds, released };
}

async function announceLeft({ roomIds, released }, userId) {
  if (!roomIds.length) return;
  const u = await db('users').where({ id: userId }).first();
  for (const roomId of roomIds) {
    emitToVoiceRoom(roomId, 'room.listener_left', {
      roomId: toId('room', roomId),
      userId: toId('usr', userId),
      user: u ? peer(u) : null,
      listenerCount: await listenerCount(db, roomId),
      removed: false,
    });
    leaveVoiceRoom(userId, roomId);
  }
  await announceRelease(userId, released);
}

export async function joinRoom(user, idParam) {
  const roomId = roomIdFrom(idParam);
  requireReady(user);
  const settings = await getSettings();

  const result = await withTx(async (trx) => {
    const room = await lockRoom(trx, roomId);
    if (!room) throw notFound('Room not found');
    // Lock the account before any plain read, so two joins of different rooms by the same user
    // run one after the other and the second one sees (and leaves) the first room.
    // Order is always room -> user, the same as gifts and room end.
    const me = await lockUser(trx, user.id);
    if (room.status !== 'live') throw roomEnded();
    if (room.host_id === user.id) throw forbidden('You are the host of this room');
    // Already inside: nothing changes and nothing is charged.
    if (await currentParticipation(trx, roomId, user.id)) return { joined: false, left: null, charged: 0, balance: me.coin_balance };
    const removed = await trx('room_participants').where({ room_id: roomId, user_id: user.id, removed: true }).first('id');
    if (removed) throw forbidden('The host removed you from this room');
    if (await isBlockedEitherWay(trx, user.id, room.host_id)) throw userBlocked('You cannot join this room');

    // Seats. The room row is locked, so two joins cannot both take the last seat.
    // ROOM_FULL: every seat is taken (VIP would not help). VIP_SEATS_ONLY: only VIP seats are free.
    const allSeats = roomSeatLimit(settings, true);
    if (allSeats !== null) {
      const taken = await listenerCount(trx, roomId);
      if (taken >= allSeats) throw roomFull();
      if (!isVipActive(me) && taken >= roomSeatLimit(settings, false)) throw vipSeatsOnly();
    }

    // A listener is in one room at a time.
    const left = await leaveRoomsOf(trx, user.id, roomId);

    const fee = roomFee(room, settings);
    const { host, platform } = splitShare(fee, settings.hostSharePercent);
    const [pid] = await trx('room_participants').insert({
      room_id: roomId,
      user_id: user.id,
      entry_fee: fee,
      host_share: host,
      platform_share: platform,
      joined_at: new Date(),
    });
    await addRoomEntry(trx, { room_id: roomId, user_id: user.id, type: 'join' });
    let balance = me.coin_balance;
    if (fee > 0) {
      // Saved first, then charged. If the debit fails the whole join rolls back.
      balance = await debitCoins(trx, user.id, fee, {
        type: 'room_entry',
        title: `Room entry: ${room.name}`,
        refType: 'room_join',
        refId: pid,
        key: `room_join:${pid}`,
      });
      await creditEarnings(trx, room.host_id, host, {
        type: 'room_entry_earn',
        title: `Room entry: ${room.name}`,
        refType: 'room_join',
        refId: pid,
        key: `room_join:${pid}:earn`,
      });
    }
    return { joined: true, left, charged: fee, balance };
  });

  if (result.joined) {
    await announceLeft(result.left, user.id);
    joinVoiceRoom(user.id, roomId);
    const fresh = await db('users').where({ id: user.id }).first();
    emitToVoiceRoom(roomId, 'room.listener_joined', {
      roomId: toId('room', roomId),
      // user and listener are the same object (listener: older apps).
      user: peer(fresh),
      listener: peer(fresh),
      listenerCount: await listenerCount(db, roomId),
    });
  }
  return { ...(await roomDetail(roomId, user.id)), coinsCharged: result.charged, coinBalance: result.balance };
}

export async function leaveRoom(user, idParam) {
  const roomId = roomIdFrom(idParam);
  if (!(await db('rooms').where({ id: roomId }).first('id'))) throw notFound('Room not found');
  const left = await withTx(async (trx) => {
    await lockUser(trx, user.id);
    const p = await currentParticipation(trx, roomId, user.id);
    if (!p) return null;
    await trx('room_participants').where({ id: p.id }).update({ left_at: new Date() });
    return { roomIds: [roomId], released: await releaseStage(trx, user.id, [roomId]) };
  });
  if (left) await announceLeft(left, user.id);
  return { ok: true };
}

// Agora connection details for a voice room. role "host" and "speaker" (someone on a stage seat)
// get a publisher token; "audience" (other listeners) a subscriber token, which cannot publish once
// Agora co-host authentication is on. The Agora user account (uid, account) is the SJoy user id.
// After room.seats puts the app on a seat (or takes it off), it asks again for the new role.
export async function roomRtc(user, idParam) {
  const roomId = roomIdFrom(idParam);
  const room = await db('rooms').where({ id: roomId }).first();
  if (!room) throw notFound('Room not found');
  if (room.status !== 'live') throw roomEnded();
  let role = 'host';
  let seat = null;
  if (room.host_id !== user.id) {
    if (!(await currentParticipation(db, roomId, user.id))) throw forbidden('Join the room first');
    const s = await seatOf(db, roomId, user.id);
    seat = s ? s.seat_index : null;
    role = s ? 'speaker' : 'audience';
  }
  const { expiresAt, ...rest } = rtcCredentials(toId('room', roomId), toId('usr', user.id), role === 'audience' ? 'subscriber' : 'publisher');
  return { ...rest, account: rest.uid, role, seat, expiresAt };
}

// ---------- Gifts ----------

export async function listGifts() {
  const rows = await db('gifts').where({ is_active: true }).orderBy([{ column: 'sort_order' }, { column: 'id' }]);
  return { items: rows.map(serializeGift) };
}

const giftSchema = z.object({
  giftId: z.string('giftId is required').min(1, 'giftId is required'),
  // Who gets it: the room host (the default) or an approved host on a stage seat.
  recipientId: z.string('recipientId must be text').min(1, 'recipientId is invalid').nullable().optional(),
  count: z.number('count must be a number').int('count must be a whole number').min(1, 'count must be 1 to 99').max(99, 'count must be 1 to 99').optional(),
});

// The host and listeners can send; the recipient earns the host share of price x count.
export async function sendGift(user, idParam, body) {
  const roomId = roomIdFrom(idParam);
  const { giftId, recipientId, count = 1 } = parse(giftSchema, body);
  const gid = parseId('gft', giftId);
  if (!gid) throw validation('giftId is invalid');
  const rid = recipientId ? parseId('usr', recipientId) : null;
  if (recipientId && !rid) throw validation('recipientId is invalid');
  requireReady(user);
  const settings = await getSettings();

  const result = await withTx(async (trx) => {
    const room = await lockRoom(trx, roomId);
    if (!room) throw notFound('Room not found');
    if (room.status !== 'live') throw roomEnded();
    if (room.host_id !== user.id && !(await currentParticipation(trx, roomId, user.id))) {
      throw forbidden('Only people inside this room can send gifts');
    }
    const to = rid ?? room.host_id;
    if (to === user.id) throw validation('You cannot send a gift to yourself');
    if (to !== room.host_id) {
      const onSeat = await seatOf(trx, roomId, to);
      const u = onSeat ? await trx('users').where({ id: to }).first('host_verification', 'status') : null;
      if (u?.host_verification !== 'approved' || u.status !== 'active') {
        throw validation('Gifts go to the room host or to a host on a seat');
      }
    }
    const gift = await trx('gifts').where({ id: gid, is_active: true }).first();
    if (!gift) throw validation('This gift is not available');

    const total = gift.price_coins * count;
    const title = count > 1 ? `Gift: ${gift.name} x${count}` : `Gift: ${gift.name}`;
    const { host, platform } = splitShare(total, settings.hostSharePercent);
    const [sendId] = await trx('gift_sends').insert({
      room_id: roomId,
      gift_id: gift.id,
      sender_id: user.id,
      host_id: to,
      price_coins: total,
      quantity: count,
      host_share: host,
      platform_share: platform,
      created_at: new Date(),
    });
    const balance = await debitCoins(trx, user.id, total, { type: 'gift', title, refType: 'gift_send', refId: sendId, key: `gift:${sendId}` });
    await creditEarnings(trx, to, host, { type: 'gift_earn', title, refType: 'gift_send', refId: sendId, key: `gift:${sendId}:earn` });
    const messageId = await addRoomEntry(trx, { room_id: roomId, user_id: user.id, type: 'gift', gift_id: gift.id, quantity: count, recipient_id: to });
    return { gift, total, balance, recipientId: to, hostEarnings: host, messageId };
  });

  const gift = serializeGift(result.gift);
  const [users, gifters, seats, received] = await Promise.all([
    loadUsers(db, [user.id, result.recipientId]),
    topGifters(db, roomId),
    seatList(db, roomId, settings),
    giftCoinsTo(db, roomId, [result.recipientId]),
  ]);
  const recipient = users.get(result.recipientId);
  emitToVoiceRoom(roomId, 'room.gift', {
    roomId: toId('room', roomId),
    // The same id as the gift entry in GET /rooms/:id/messages.
    id: toId('rmsg', result.messageId),
    gift,
    count,
    totalCoins: result.total,
    fullScreen: result.total >= FULL_SCREEN_COINS || !!result.gift.animation_url,
    sender: peer(users.get(user.id)),
    recipient: recipient ? peer(recipient) : null,
    // The recipient's id (the room host unless the gift went to a host on a seat).
    hostId: toId('usr', result.recipientId),
    recipientGiftCoins: received.get(result.recipientId) ?? 0,
    topGifters: gifters,
    seats,
  });
  return { gift, count, coinsCharged: result.total, coinBalance: result.balance, hostEarningsCredited: result.hostEarnings };
}

// ---------- System ----------

export async function currentVoiceRoomIds(userId) {
  const hosted = await db('rooms').where({ host_id: userId, status: 'live' }).pluck('id');
  const listening = await db('room_participants as p')
    .join('rooms as r', 'r.id', 'p.room_id')
    .where({ 'p.user_id': userId, 'r.status': 'live' })
    .whereNull('p.left_at')
    .pluck('p.room_id');
  return [...new Set([...hosted, ...listening])];
}

// The live room this account hosts, or else the one it listens in, or null.
export async function currentRoom(userId) {
  const hosted = await db('rooms').where({ host_id: userId, status: 'live' }).orderBy('id', 'desc').first('id');
  if (hosted) return { room: await roomObject(hosted.id), role: 'host' };
  const seat = await db('room_participants as p')
    .join('rooms as r', 'r.id', 'p.room_id')
    .where({ 'p.user_id': userId, 'r.status': 'live' })
    .whereNull('p.left_at')
    .orderBy('p.id', 'desc')
    .first('p.room_id');
  return seat ? { room: await roomObject(seat.room_id), role: 'listener' } : null;
}

// A listener inside now, or one who left after `since`.
const listenerSince = (since) =>
  function () {
    this.select(1)
      .from('room_participants as p')
      .whereRaw('p.room_id = rooms.id')
      .andWhere((w) => w.whereNull('p.left_at').orWhere('p.left_at', '>', since));
  };

// A live room with no listener for ROOM_EMPTY_MINUTES ends by itself (room.ended, reason "empty"),
// so a host whose app left the room screen without ending it does not stay busy for ever.
// Empty since the last listener left, or since it started when nobody joined. 0 turns this off.
export async function closeEmptyRooms(now = new Date()) {
  if (env.roomEmptyMinutes <= 0) return 0;
  const since = new Date(now.getTime() - env.roomEmptyMinutes * 60_000);
  const ids = await db('rooms')
    .where({ status: 'live' })
    .where('created_at', '<=', since)
    .whereNotExists(listenerSince(since))
    .pluck('id');
  let closed = 0;
  for (const id of ids) {
    // Someone may have joined since the query: check again under the room lock (join takes it too).
    const stillEmpty = async (trx) => !(await trx('rooms').where({ id }).whereExists(listenerSince(since)).first('id'));
    if (await forceEndRoom(id, { reason: 'empty', onlyIf: stillEmpty })) closed += 1;
  }
  return closed;
}

// Leave rooms as listener and end rooms as host: socket gone for too long (host_left), suspended or
// blocked by an admin (admin_closed), or the account deleted (host_ended).
export async function dropUserFromRooms(userId, reason = 'host_left') {
  const left = await withTx(async (trx) => {
    await lockUser(trx, userId);
    return leaveRoomsOf(trx, userId);
  });
  await announceLeft(left, userId);
  const live = await db('rooms').where({ host_id: userId, status: 'live' }).pluck('id');
  for (const roomId of live) await forceEndRoom(roomId, { reason });
}

// Ends a live room from the server side (host gone, empty, or an admin). No refund of entry fees.
// onlyIf(trx, room) can still say no once the room is locked; inTx(trx, room) runs in the same
// transaction (admin audit). Returns false when nothing ended.
export async function forceEndRoom(roomId, { inTx, onlyIf, reason = 'host_ended' } = {}) {
  const changed = await withTx(async (trx) => {
    const room = await lockRoom(trx, roomId);
    if (!room || room.status !== 'live') return false;
    if (onlyIf && !(await onlyIf(trx, room))) return false;
    await closeRoom(trx, room);
    if (inTx) await inTx(trx, room);
    return true;
  });
  if (changed) announceEnded(roomId, reason);
  return changed;
}

// Admin: mark a room free or paid. Paid needs the global fee to be set first.
export async function setRoomPaid(roomId, isPaid) {
  const settings = await getSettings();
  if (isPaid && !(Number.isInteger(settings.roomEntryFeeCoins) && settings.roomEntryFeeCoins > 0)) {
    throw invalidState('Set roomEntryFeeCoins before making a room paid');
  }
  const room = await db('rooms').where({ id: roomId }).first();
  if (!room) throw notFound('Room not found');
  if (room.status !== 'live') throw roomEnded();
  await db('rooms').where({ id: roomId }).update({ is_paid: !!isPaid });
  emitToVoiceRoom(roomId, 'room.updated', roomUpdate({ ...room, is_paid: !!isPaid }, settings));
  return roomObject(roomId);
}
