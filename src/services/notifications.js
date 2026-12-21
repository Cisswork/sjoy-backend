// The in-app notification list (GET /notifications).
// notifyUser() keeps the notification in the list, tells an open app over the socket
// ("notification.new") and sends the push. Chat messages and ringing calls are pushed but not kept:
// the chat list (unreadCount) and the call history already show them.
import { db } from '../db/knex.js';
import { notFound } from '../lib/errors.js';
import { parseId, toId, PREFIX } from '../lib/ids.js';
import { pageParams, finishPage, cursorId } from '../lib/pagination.js';
import { iso } from './serializers.js';
import { emitToUser } from './realtime.js';
import { pushToUser, stringData } from './push.js';

// Older notifications are deleted by the hourly cleanup.
export const NOTIFICATION_KEEP_DAYS = 90;

// Push types that are also kept in the list. Their data.type is the notification's type.
export const LISTED_TYPES = Object.freeze([
  'call.missed',
  'host.approved',
  'host.rejected',
  'payout.paid',
  'payout.rejected',
  'wallet.credit',
  'vip',
  'account.status',
  'account.warning',
  'report.reviewed',
  'support.reply',
  'support.closed',
  'announcement',
  'media.rejected',
  'test',
]);
const LISTED = new Set(LISTED_TYPES);

function parseData(s) {
  try {
    const v = JSON.parse(s);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

export function serializeNotification(n) {
  return {
    id: toId(PREFIX.notification, n.id),
    type: n.type,
    title: n.title,
    body: n.body,
    createdAt: iso(n.created_at),
    readAt: iso(n.read_at),
    data: n.data ? parseData(n.data) : {},
  };
}

async function unreadCount(userId) {
  const row = await db('notifications').where({ user_id: userId }).whereNull('read_at').count({ n: '*' }).first();
  return Number(row?.n ?? 0);
}

// Never throws: a failed save must not fail the request that caused it.
async function keep(userId, { title, body, data }) {
  const { type, ...rest } = data;
  if (!LISTED.has(type)) return null;
  try {
    const row = {
      user_id: userId,
      type,
      title: String(title ?? '').slice(0, 150),
      body: String(body ?? '').slice(0, 500),
      data: JSON.stringify(stringData(rest)),
      created_at: new Date(),
    };
    const [id] = await db('notifications').insert(row);
    const notification = serializeNotification({ ...row, id, read_at: null });
    emitToUser(userId, 'notification.new', { notification, unreadCount: await unreadCount(userId) });
    return notification;
  } catch (err) {
    console.error('[notifications] save failed:', err.message);
    return null;
  }
}

// Keeps the notification (when its type is listed), then sends the push in the background.
// Never throws. Awaiting it waits only for the save; `push` resolves with the push result.
export async function notifyUser(userId, { title, body = '', data = {}, ttlSeconds = null }) {
  const notification = await keep(userId, { title, body, data });
  const push = pushToUser(userId, { title, body, data, ttlSeconds });
  return { notification, push };
}

// GET /notifications?cursor=&limit= . Newest first.
export async function listNotifications(user, query) {
  const { limit, cursor } = pageParams(query, { defaultLimit: 30, maxLimit: 50 });
  const before = cursorId(cursor);
  const q = db('notifications').where({ user_id: user.id }).orderBy('id', 'desc').limit(limit + 1);
  if (before) q.where('id', '<', before);
  const [rows, unread] = await Promise.all([q, unreadCount(user.id)]);
  const page = finishPage(rows, limit, (n) => ({ id: n.id }));
  return { items: page.items.map(serializeNotification), nextCursor: page.nextCursor, unreadCount: unread };
}

// POST /notifications/:id/read. Reading one that is already read changes nothing.
export async function markNotificationRead(user, idParam) {
  const id = parseId(PREFIX.notification, idParam);
  const row = id ? await db('notifications').where({ id, user_id: user.id }).first('id', 'read_at') : null;
  if (!row) throw notFound('Notification not found');
  if (!row.read_at) await db('notifications').where({ id }).whereNull('read_at').update({ read_at: new Date() });
  return { ok: true, unreadCount: await unreadCount(user.id) };
}

// POST /notifications/read-all
export async function markAllNotificationsRead(user) {
  await db('notifications').where({ user_id: user.id }).whereNull('read_at').update({ read_at: new Date() });
  return { ok: true, unreadCount: 0 };
}

// Hourly: notifications older than NOTIFICATION_KEEP_DAYS. Returns how many were deleted.
export async function cleanupNotifications(now = new Date()) {
  const cutoff = new Date(now.getTime() - NOTIFICATION_KEEP_DAYS * 86_400_000);
  let deleted = 0;
  for (;;) {
    const ids = await db('notifications').where('created_at', '<', cutoff).orderBy('id').limit(1000).pluck('id');
    if (!ids.length) break;
    deleted += await db('notifications').whereIn('id', ids).del();
    if (ids.length < 1000) break;
  }
  return deleted;
}
