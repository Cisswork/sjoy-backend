import { parseBuffer } from 'music-metadata';
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { validation, forbidden, notFound, userBlocked } from '../lib/errors.js';
import { z, parse } from '../lib/validate.js';
import { parseId, toId } from '../lib/ids.js';
import { withTx } from '../lib/tx.js';
import { sniffType, storeFile, signedMediaUrl } from '../lib/files.js';
import { pageParams, finishPage, cursorId } from '../lib/pagination.js';
import { peer, iso, loadUsers } from './serializers.js';
import { isBlockedEitherWay } from './blocks.js';
import { emitToUser } from './realtime.js';
import { pushToUser } from './push.js';

const MAX_VOICE_SECONDS = 60;
const peerIdOf = (c, me) => (c.user_a_id === me ? c.user_b_id : c.user_a_id);
const myReadField = (c, me) => (c.user_a_id === me ? 'a_last_read_message_id' : 'b_last_read_message_id');

export function serializeMessage(m) {
  return {
    id: toId('msg', m.id),
    senderId: toId('usr', m.sender_id),
    type: m.type,
    text: m.type === 'text' ? m.text : null,
    // Private file, signed link valid for 24 h. Lists and socket events always carry a fresh one.
    voiceUrl: m.type === 'voice' ? signedMediaUrl(m.voice_file) : null,
    durationSeconds: m.type === 'voice' ? m.duration_seconds : null,
    createdAt: iso(m.created_at),
  };
}

function preview(m) {
  if (!m) return null;
  const text = m.type === 'voice' ? 'Voice note' : m.text.length > 100 ? `${m.text.slice(0, 100)}…` : m.text;
  return { type: m.type, preview: text, createdAt: iso(m.created_at) };
}

// Builds conversation objects for `me` in one pass (peers, last messages, unread counts).
async function serializeConversations(convs, me) {
  if (!convs.length) return [];
  const users = await loadUsers(db, convs.map((c) => peerIdOf(c, me)));
  const lastIds = convs.map((c) => c.last_message_id).filter(Boolean);
  const lastMsgs = lastIds.length ? await db('messages').whereIn('id', lastIds) : [];
  const lastById = new Map(lastMsgs.map((m) => [m.id, m]));
  const unreadRows = await db('messages as m')
    .join('conversations as c', 'c.id', 'm.conversation_id')
    .whereIn('m.conversation_id', convs.map((c) => c.id))
    .whereNot('m.sender_id', me)
    .whereRaw('m.id > (CASE WHEN c.user_a_id = ? THEN c.a_last_read_message_id ELSE c.b_last_read_message_id END)', [me])
    .groupBy('m.conversation_id')
    .select('m.conversation_id')
    .count({ n: '*' });
  const unread = new Map(unreadRows.map((r) => [r.conversation_id, Number(r.n)]));

  return convs.map((c) => ({
    id: toId('cnv', c.id),
    peer: peer(users.get(peerIdOf(c, me)), { withAvailability: true }),
    lastMessage: preview(lastById.get(c.last_message_id)),
    unreadCount: unread.get(c.id) ?? 0,
  }));
}

export async function listConversations(user, query) {
  const { limit, cursor } = pageParams(query, { defaultLimit: 20, maxLimit: 50 });
  const me = user.id;
  const q = db('conversations as c')
    .select('c.*')
    .where((w) => w.where('c.user_a_id', me).orWhere('c.user_b_id', me))
    .whereNotNull('c.last_message_id')
    .whereNotExists(function () {
      this.select(1)
        .from('blocks as b')
        .whereRaw(
          '((b.blocker_id = c.user_a_id AND b.blocked_id = c.user_b_id) OR (b.blocker_id = c.user_b_id AND b.blocked_id = c.user_a_id))',
        );
    });
  if (cursor) {
    const at = new Date(cursor.at);
    if (Number.isNaN(at.getTime()) || !Number.isSafeInteger(cursor.id)) throw validation('Invalid cursor');
    q.where((w) => w.where('c.last_activity_at', '<', at).orWhere((x) => x.where('c.last_activity_at', at).andWhere('c.id', '<', cursor.id)));
  }
  const rows = await q.orderBy([{ column: 'c.last_activity_at', order: 'desc' }, { column: 'c.id', order: 'desc' }]).limit(limit + 1);
  const page = finishPage(rows, limit, (c) => ({ at: new Date(c.last_activity_at).toISOString(), id: c.id }));
  return { items: await serializeConversations(page.items, me), nextCursor: page.nextCursor };
}

export async function openConversation(user, body) {
  const { userId } = parse(z.object({ userId: z.string().min(1, 'userId is required') }), body);
  const other = parseId('usr', userId);
  if (!other) throw validation('userId is invalid');
  if (other === user.id) throw validation('You cannot chat with yourself');
  const target = await db('users').where({ id: other }).first('id', 'status');
  if (!target || target.status !== 'active') throw notFound('User not found');
  if (await isBlockedEitherWay(db, user.id, other)) throw userBlocked();

  const [a, b] = user.id < other ? [user.id, other] : [other, user.id];
  const now = new Date();
  await db('conversations')
    .insert({ user_a_id: a, user_b_id: b, last_activity_at: now, created_at: now })
    .onConflict(['user_a_id', 'user_b_id'])
    .ignore();
  const conv = await db('conversations').where({ user_a_id: a, user_b_id: b }).first();
  return (await serializeConversations([conv], user.id))[0];
}

async function participantConversation(user, idParam) {
  const id = parseId('cnv', idParam);
  if (!id) throw notFound('Conversation not found');
  const conv = await db('conversations').where({ id }).first();
  if (!conv) throw notFound('Conversation not found');
  if (conv.user_a_id !== user.id && conv.user_b_id !== user.id) throw forbidden('You are not part of this conversation');
  return conv;
}

export async function listMessages(user, idParam, query) {
  const conv = await participantConversation(user, idParam);
  const { limit, cursor } = pageParams(query, { defaultLimit: 30, maxLimit: 100 });
  const q = db('messages').where({ conversation_id: conv.id });
  const before = cursorId(cursor);
  if (before) q.where('id', '<', before);
  const rows = await q.orderBy('id', 'desc').limit(limit + 1);
  const page = finishPage(rows, limit, (m) => ({ id: m.id }));
  return { items: page.items.map(serializeMessage), nextCursor: page.nextCursor };
}

async function insertMessage(user, conv, fields) {
  const now = new Date();
  const messageId = await withTx(async (trx) => {
    const [id] = await trx('messages').insert({ conversation_id: conv.id, sender_id: user.id, ...fields, created_at: now });
    // GREATEST: when two messages commit out of order, the pointers never move back.
    const readField = myReadField(conv, user.id);
    await trx('conversations')
      .where({ id: conv.id })
      .update({
        last_message_id: trx.raw('GREATEST(COALESCE(last_message_id, 0), ?)', [id]),
        last_activity_at: now,
        [readField]: trx.raw('GREATEST(??, ?)', [readField, id]),
      });
    return id;
  });
  const message = serializeMessage(await db('messages').where({ id: messageId }).first());
  const other = peerIdOf(conv, user.id);
  const payload = { conversationId: toId('cnv', conv.id), message };
  emitToUser(user.id, 'chat.message', payload);
  emitToUser(other, 'chat.message', payload);
  pushToUser(other, {
    title: user.display_name || 'New message',
    body: fields.type === 'voice' ? 'Voice note' : fields.text.slice(0, 120),
    data: { type: 'chat.message', conversationId: payload.conversationId },
  });
  return message;
}

const textSchema = z.object({
  type: z.literal('text', 'type must be text'),
  text: z
    .string()
    .max(2000, 'Message can be at most 2000 characters')
    .refine((s) => s.trim().length > 0, 'Message cannot be empty'),
});

export async function sendText(user, idParam, body) {
  const conv = await participantConversation(user, idParam);
  const { text } = parse(textSchema, body);
  if (await isBlockedEitherWay(db, conv.user_a_id, conv.user_b_id)) throw userBlocked();
  return insertMessage(user, conv, { type: 'text', text });
}

export async function sendVoice(user, idParam, file) {
  const conv = await participantConversation(user, idParam);
  if (!file) throw validation('file is required');
  const kind = sniffType(file.buffer);
  if (kind !== 'm4a' && kind !== 'aac') throw validation('Voice note must be an m4a or aac file');

  let duration;
  try {
    const meta = await parseBuffer(
      file.buffer,
      { mimeType: kind === 'm4a' ? 'audio/mp4' : 'audio/aac', size: file.buffer.length },
      { duration: true, skipCovers: true },
    );
    duration = meta.format.duration;
  } catch {
    throw validation('Could not read this audio file');
  }
  if (!Number.isFinite(duration) || duration <= 0) throw validation('Could not read the voice note length');
  if (duration > MAX_VOICE_SECONDS + 0.5) throw validation(`Voice note can be at most ${MAX_VOICE_SECONDS} seconds`);

  if (await isBlockedEitherWay(db, conv.user_a_id, conv.user_b_id)) throw userBlocked();
  const stored = await storeFile(env.privateDir, 'voice', kind, file.buffer);
  return insertMessage(user, conv, {
    type: 'voice',
    voice_file: stored,
    duration_seconds: Math.min(MAX_VOICE_SECONDS, Math.max(1, Math.round(duration))),
  });
}

export async function markRead(user, idParam) {
  const conv = await participantConversation(user, idParam);
  if (conv.last_message_id) {
    const field = myReadField(conv, user.id);
    await db('conversations')
      .where({ id: conv.id })
      .where(field, '<', conv.last_message_id)
      .update({ [field]: conv.last_message_id });
  }
  return { ok: true };
}
