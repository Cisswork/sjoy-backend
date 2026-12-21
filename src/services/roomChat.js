// Room chat. The host and listeners send text (at most 300 characters, one a second). Words from
// chatBlockedWords are hidden as ***; phone numbers and links are refused (MESSAGE_BLOCKED), so
// people cannot take a listener off the app. An admin can delete a message or mute someone in a room.
// The history (GET /rooms/:id/messages) also holds gift and join entries; live, those arrive as
// room.gift and room.listener_joined, and only text and system entries come as room.message.
import { db } from '../db/knex.js';
import { notFound, tooManyRequests, chatMuted, messageBlocked } from '../lib/errors.js';
import { z, parse } from '../lib/validate.js';
import { toId } from '../lib/ids.js';
import { withTx } from '../lib/tx.js';
import { pageParams, finishPage, cursorId } from '../lib/pagination.js';
import { getSettings } from './settings.js';
import { lockUser } from './wallet.js';
import { peer, loadUsers, iso } from './serializers.js';
import { emitToVoiceRoom } from './realtime.js';
import { roomIdFrom, roomMember, serializeGift } from './roomCommon.js';

export const ROOM_TEXT_MAX = 300;
const SEND_GAP_MS = 1000;

// Seven or more digits, with spaces, dots, dashes or brackets between them: a phone number.
const PHONE = /(?:\p{Nd}[\s\-.()+]*){7,}/u;
const LINK =
  /(?:https?:\/\/|www\.)\S|\b(?:t\.me|wa\.me|bit\.ly|tinyurl\.com)\/|\b[\p{L}\p{N}-]+\s*(?:\.|\(dot\)|\[dot\])\s*(?:com|in|net|org|io|me|co|app|xyz|info|link|ly|gg|tv|site|online|shop|store|live|club)\b/iu;

let wordsKey = null;
let wordsRe = null;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function blockedWordsRe(words) {
  const list = (words ?? []).map((w) => String(w).trim()).filter(Boolean);
  const key = list.join('\n');
  if (key !== wordsKey) {
    wordsKey = key;
    wordsRe = list.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.map(escapeRe).join('|')})(?![\\p{L}\\p{N}])`, 'giu') : null;
  }
  return wordsRe;
}

// The text to save and show, or MESSAGE_BLOCKED. Used for chat and for the room notice.
export function cleanText(text, settings) {
  if (PHONE.test(text)) throw messageBlocked('Phone numbers are not allowed');
  if (LINK.test(text)) throw messageBlocked('Links are not allowed');
  const re = blockedWordsRe(settings.chatBlockedWords);
  return re ? text.replace(re, '***') : text;
}

export function serializeRoomMessage(m, users, gifts) {
  const sender = users.get(m.user_id);
  const recipient = m.recipient_id ? users.get(m.recipient_id) : null;
  const gift = m.gift_id ? gifts.get(m.gift_id) : null;
  return {
    id: toId('rmsg', m.id),
    roomId: toId('room', m.room_id),
    type: m.type,
    sender: sender ? peer(sender) : null,
    text: m.text,
    gift: gift ? serializeGift(gift) : null,
    count: m.quantity,
    recipient: recipient ? peer(recipient) : null,
    createdAt: iso(m.created_at),
  };
}

export async function messageViews(q, rows) {
  const [users, giftRows] = await Promise.all([
    loadUsers(q, rows.flatMap((m) => [m.user_id, m.recipient_id])),
    rows.some((m) => m.gift_id) ? q('gifts').whereIn('id', [...new Set(rows.map((m) => m.gift_id).filter(Boolean))]) : [],
  ]);
  const gifts = new Map(giftRows.map((g) => [g.id, g]));
  return rows.map((m) => serializeRoomMessage(m, users, gifts));
}

// Saves a history entry (gift, join, system) inside the caller's transaction. Returns its id.
export async function addRoomEntry(trx, row) {
  const [id] = await trx('room_messages').insert({ text: '', quantity: 1, created_at: new Date(), ...row });
  return id;
}

// GET /rooms/:id/messages?cursor=: newest first, 50 a page.
export async function listRoomMessages(user, idParam, query) {
  const roomId = roomIdFrom(idParam);
  const { limit, cursor } = pageParams(query, { defaultLimit: 50, maxLimit: 50 });
  await roomMember(db, user, roomId);
  const q = db('room_messages').where({ room_id: roomId }).whereNull('deleted_at');
  const before = cursorId(cursor);
  if (before) q.where('id', '<', before);
  const rows = await q.orderBy('id', 'desc').limit(limit + 1);
  const page = finishPage(rows, limit, (r) => ({ id: r.id }));
  return { items: await messageViews(db, page.items), nextCursor: page.nextCursor };
}

// POST /rooms/:id/messages { text }
export async function postRoomMessage(user, idParam, body) {
  const roomId = roomIdFrom(idParam);
  const { text } = parse(
    z.object({
      text: z
        .string('text is required')
        .trim()
        .min(1, 'text is required')
        .max(ROOM_TEXT_MAX, `text can be at most ${ROOM_TEXT_MAX} characters`),
    }),
    body,
  );
  const settings = await getSettings();
  const clean = cleanText(text, settings);
  const id = await withTx(async (trx) => {
    await roomMember(trx, user, roomId);
    // One at a time per account, so two quick sends cannot both pass the one-a-second check.
    await lockUser(trx, user.id);
    if (await trx('room_chat_mutes').where({ room_id: roomId, user_id: user.id }).first('user_id')) throw chatMuted();
    const last = await trx('room_messages')
      .where({ room_id: roomId, user_id: user.id, type: 'text' })
      .orderBy('created_at', 'desc')
      .first('created_at');
    if (last && Date.now() - new Date(last.created_at).getTime() < SEND_GAP_MS) throw tooManyRequests('One message a second, please');
    return addRoomEntry(trx, { room_id: roomId, user_id: user.id, type: 'text', text: clean });
  });
  const [message] = await messageViews(db, [await db('room_messages').where({ id }).first()]);
  emitToVoiceRoom(roomId, 'room.message', { roomId: toId('room', roomId), message });
  return { message };
}

// ---------- Admin ----------

export async function deleteRoomMessage(trx, adminId, roomId, messageId) {
  const m = await trx('room_messages').where({ id: messageId, room_id: roomId }).forUpdate().first();
  if (!m) throw notFound('Message not found');
  if (m.deleted_at) return { message: m, changed: false };
  await trx('room_messages').where({ id: m.id }).update({ deleted_at: new Date(), deleted_by: adminId });
  return { message: m, changed: true };
}

export function announceMessageDeleted(roomId, messageId) {
  emitToVoiceRoom(roomId, 'room.message_deleted', { roomId: toId('room', roomId), messageId: toId('rmsg', messageId) });
}
