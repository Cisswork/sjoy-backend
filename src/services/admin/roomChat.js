// Room chat moderation (panel: Live -> room). Admins read a room's chat (deleted messages too),
// delete a message (everyone in the room gets room.message_deleted) and mute or unmute someone in
// that room's chat (they get room.chat_muted; sending then fails with CHAT_MUTED).
import { db } from '../../db/knex.js';
import { notFound, validation, invalidState } from '../../lib/errors.js';
import { z, parse } from '../../lib/validate.js';
import { parseId, toId, PREFIX } from '../../lib/ids.js';
import { withTx } from '../../lib/tx.js';
import { iso, loadUsers } from '../serializers.js';
import { emitToUser } from '../realtime.js';
import { messageViews, deleteRoomMessage, announceMessageDeleted } from '../roomChat.js';
import { adminRoom, userRef } from './serializers.js';
import { audit } from './audit.js';
import { offsetPage, pageResult } from './paging.js';

const TYPES = Object.freeze(['text', 'gift', 'join', 'system']);

function roomIdParam(value) {
  const id = parseId(PREFIX.room, value);
  if (!id) throw notFound('Room not found');
  return id;
}

async function mustRoom(id) {
  const room = await db('rooms').where({ id }).first();
  if (!room) throw notFound('Room not found');
  return room;
}

async function mutedUsers(roomId) {
  const rows = await db('room_chat_mutes as m')
    .leftJoin('admins as a', 'a.id', 'm.admin_id')
    .where('m.room_id', roomId)
    .orderBy('m.created_at', 'desc')
    .select('m.user_id', 'm.created_at', 'a.id as admin_id', 'a.name as admin_name');
  const users = await loadUsers(db, rows.map((r) => r.user_id));
  return rows.map((r) => ({
    user: userRef(r.user_id, users),
    admin: r.admin_id ? { id: toId(PREFIX.admin, r.admin_id), name: r.admin_name } : null,
    createdAt: iso(r.created_at),
  }));
}

// GET /admin/rooms/:id/messages?type=text|gift|join|system&page=&limit=: newest first.
export async function adminRoomMessages(idParam, query) {
  const id = roomIdParam(idParam);
  const room = await mustRoom(id);
  const { page, limit, offset } = offsetPage(query, { defaultLimit: 50, maxLimit: 100 });
  const q = db('room_messages').where({ room_id: id });
  if (query.type) {
    if (!TYPES.includes(query.type)) throw validation(`type must be ${TYPES.join(', ')}`);
    q.where({ type: query.type });
  }
  const [{ total }] = await q.clone().count({ total: '*' });
  const rows = await q.orderBy('id', 'desc').limit(limit).offset(offset);
  const views = await messageViews(db, rows);
  const items = views.map((m, i) => ({ ...m, deletedAt: iso(rows[i].deleted_at) }));
  const [users, inside, mutes] = await Promise.all([
    loadUsers(db, [room.host_id]),
    db('room_participants').where({ room_id: id }).whereNull('left_at').count({ n: '*' }).first(),
    mutedUsers(id),
  ]);
  return { room: adminRoom(room, users, Number(inside?.n ?? 0)), mutedUsers: mutes, ...pageResult(items, { page, limit, total }) };
}

// POST /admin/rooms/:id/messages/:messageId/delete
export async function deleteRoomMessageByAdmin(ctx, idParam, messageParam) {
  const roomId = roomIdParam(idParam);
  const messageId = parseId(PREFIX.roomMessage, messageParam);
  if (!messageId) throw notFound('Message not found');
  const { message, changed } = await withTx(async (trx) => {
    const r = await deleteRoomMessage(trx, ctx.admin?.id ?? null, roomId, messageId);
    if (!r.changed) throw invalidState('This message is already deleted');
    await audit(trx, ctx, 'room.message_delete', {
      targetType: 'room',
      targetId: roomId,
      details: { message: toId(PREFIX.roomMessage, messageId), sender: toId(PREFIX.user, r.message.user_id), type: r.message.type, text: r.message.text },
    });
    return r;
  });
  if (changed) announceMessageDeleted(roomId, messageId);
  return { ok: true, messageId: toId(PREFIX.roomMessage, message.id) };
}

const muteSchema = z.object({
  userId: z.string('userId is required').min(1, 'userId is required'),
  muted: z.boolean('muted must be true or false'),
});

// POST /admin/rooms/:id/chat-mute { userId, muted }
export async function setRoomChatMute(ctx, idParam, body) {
  const roomId = roomIdParam(idParam);
  const { userId, muted } = parse(muteSchema, body);
  const target = parseId(PREFIX.user, userId);
  if (!target) throw notFound('User not found');
  await mustRoom(roomId);
  await withTx(async (trx) => {
    if (!(await trx('users').where({ id: target }).first('id'))) throw notFound('User not found');
    const row = await trx('room_chat_mutes').where({ room_id: roomId, user_id: target }).forUpdate().first();
    if (muted === !!row) throw invalidState(muted ? 'This user is already muted in this room' : 'This user is not muted in this room');
    if (muted) await trx('room_chat_mutes').insert({ room_id: roomId, user_id: target, admin_id: ctx.admin.id, created_at: new Date() });
    else await trx('room_chat_mutes').where({ room_id: roomId, user_id: target }).del();
    await audit(trx, ctx, muted ? 'room.chat_mute' : 'room.chat_unmute', { targetType: 'room', targetId: roomId, details: { user: toId(PREFIX.user, target) } });
  });
  emitToUser(target, 'room.chat_muted', { roomId: toId(PREFIX.room, roomId), muted });
  return { ok: true, mutedUsers: await mutedUsers(roomId) };
}
