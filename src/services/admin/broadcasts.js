// Notifications an admin sends from the panel: a subject and a message, to chosen accounts (1 to
// 100) or to a group (all hosts, all users who are not hosts, everyone). Every account gets a row
// in its notification list (type 'announcement'), the socket event notification.new and a push.
// Chosen accounts are sent before the request answers. A group is sent in batches in the
// background; the list shows how far it got, and the job below carries on after a restart.
import { db } from '../../db/knex.js';
import { invalidState, notFound, validation } from '../../lib/errors.js';
import { z, parse } from '../../lib/validate.js';
import { parseId, toId, PREFIX } from '../../lib/ids.js';
import { withTx } from '../../lib/tx.js';
import { iso } from '../serializers.js';
import { emitToUser } from '../realtime.js';
import { serializeNotification } from '../notifications.js';
import { pushReady, pushToUsers } from '../push.js';
import { adminUser } from './serializers.js';
import { audit } from './audit.js';
import { offsetPage, pageResult } from './paging.js';

export const AUDIENCES = Object.freeze(['chosen', 'hosts', 'users', 'everyone']);
export const GROUPS = Object.freeze(['hosts', 'users', 'everyone']);
export const MAX_CHOSEN = 100;
export const TITLE_MAX = 100;
export const MESSAGE_MAX = 500;
const TYPE = 'announcement';
const BATCH = 500;

// A group is the active accounts in it: suspended, blocked and deleted accounts get nothing.
function groupQuery(audience) {
  const q = db('users').where({ status: 'active' });
  if (audience === 'hosts') q.where('host_verification', 'approved');
  else if (audience === 'users') q.whereNot('host_verification', 'approved');
  return q;
}

// GET /admin/notifications/audiences: how many accounts each group has now, and whether pushes work.
export async function audienceCounts() {
  const [row, ready] = await Promise.all([
    db('users')
      .where({ status: 'active' })
      .first(db.raw('COUNT(*) as everyone'), db.raw("COALESCE(SUM(host_verification = 'approved'), 0) as hosts")),
    pushReady(),
  ]);
  const everyone = Number(row?.everyone ?? 0);
  const hosts = Number(row?.hosts ?? 0);
  return { everyone, hosts, users: everyone - hosts, pushReady: ready };
}

async function adminsById(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const rows = await db('admins').whereIn('id', unique).select('id', 'name', 'email');
  return new Map(rows.map((a) => [a.id, { id: toId(PREFIX.admin, a.id), name: a.name, email: a.email }]));
}

const chosenIds = (b) => (b.user_ids ? JSON.parse(b.user_ids) : []);

function serializeBroadcast(b, admins) {
  return {
    id: toId(PREFIX.broadcast, b.id),
    audience: b.audience,
    title: b.title,
    message: b.body,
    status: b.status,
    recipients: b.recipients,
    done: b.done_count,
    push: { sent: b.pushed_count, off: b.push_off_count, noPhone: b.no_phone_count, failed: b.push_failed_count },
    admin: admins.get(b.admin_id) ?? null,
    createdAt: iso(b.created_at),
    finishedAt: iso(b.finished_at),
  };
}

// GET /admin/notifications?page=&limit= . Newest first.
export async function listBroadcasts(query) {
  const { page, limit, offset } = offsetPage(query, { defaultLimit: 25, maxLimit: 100 });
  const [{ total }] = await db('broadcasts').count({ total: '*' });
  const rows = await db('broadcasts').orderBy('id', 'desc').limit(limit).offset(offset);
  const admins = await adminsById(rows.map((b) => b.admin_id));
  return pageResult(
    rows.map((b) => serializeBroadcast(b, admins)),
    { page, limit, total },
  );
}

async function findBroadcast(idParam) {
  const id = parseId(PREFIX.broadcast, idParam);
  const b = id ? await db('broadcasts').where({ id }).first() : null;
  if (!b) throw notFound('Notification not found');
  return b;
}

// GET /admin/notifications/:id . users: the chosen accounts ([] for a group).
export async function getBroadcast(idParam) {
  return broadcastView(await findBroadcast(idParam));
}

async function broadcastView(b) {
  const ids = chosenIds(b);
  const [admins, users] = await Promise.all([
    adminsById([b.admin_id]),
    ids.length ? db('users').whereIn('id', ids).orderBy('id') : [],
  ]);
  return { notification: serializeBroadcast(b, admins), users: users.map(adminUser) };
}

const sendSchema = z.object({
  audience: z.enum(AUDIENCES, `audience must be ${AUDIENCES.join(', ')}`),
  userIds: z.array(z.string('Each user id must be text'), 'userIds must be a list of usr_ ids').optional(),
  title: z
    .string('Write a subject')
    .trim()
    .min(1, 'Write a subject')
    .max(TITLE_MAX, `Subject can be at most ${TITLE_MAX} characters`),
  message: z
    .string('Write a message')
    .trim()
    .min(1, 'Write a message')
    .max(MESSAGE_MAX, `Message can be at most ${MESSAGE_MAX} characters`),
  confirm: z.boolean('confirm must be true or false').optional(),
});

// Accounts that cannot get it: unknown ids and deleted accounts.
async function checkChosen(raw) {
  if (!raw?.length) throw validation('Choose at least one user or host');
  const ids = [];
  for (const value of raw) {
    const id = parseId(PREFIX.user, value);
    if (!id) throw validation(`Not a user id: ${String(value).slice(0, 30)}`);
    if (!ids.includes(id)) ids.push(id);
  }
  if (ids.length > MAX_CHOSEN) throw validation(`Choose at most ${MAX_CHOSEN} accounts. For more, send to a group`);
  const live = new Set(await db('users').whereIn('id', ids).whereNot({ status: 'deleted' }).pluck('id'));
  const missing = ids.filter((id) => !live.has(id));
  if (missing.length) {
    throw validation(`These accounts do not exist or were deleted: ${missing.map((id) => toId(PREFIX.user, id)).join(', ')}`);
  }
  return ids.sort((a, b) => a - b);
}

// POST /admin/notifications
export async function sendBroadcast(ctx, body) {
  const input = parse(sendSchema, body);
  const now = new Date();
  let row;
  if (input.audience === 'chosen') {
    const ids = await checkChosen(input.userIds);
    row = { user_ids: JSON.stringify(ids), recipients: ids.length, up_to_user_id: ids.at(-1) };
  } else {
    if (input.userIds?.length) throw validation('userIds is only for audience "chosen"');
    if (input.confirm !== true) throw validation('Tick the box to confirm sending to the whole group');
    const upTo = Number((await db('users').max({ m: 'id' }).first())?.m ?? 0);
    const { n } = await groupQuery(input.audience).where('id', '<=', upTo).count({ n: '*' }).first();
    if (!Number(n)) throw validation('Nobody is in this group yet');
    row = { user_ids: null, recipients: Number(n), up_to_user_id: upTo };
  }
  const id = await withTx(async (trx) => {
    if (input.audience !== 'chosen') {
      const busy = await trx('broadcasts').whereNot({ audience: 'chosen' }).where({ status: 'sending' }).forUpdate().first('id');
      if (busy) throw invalidState('Another group notification is still being sent. Wait until it finishes.');
    }
    const [newId] = await trx('broadcasts').insert({
      admin_id: ctx.admin.id,
      audience: input.audience,
      title: input.title,
      body: input.message,
      status: 'sending',
      created_at: now,
      ...row,
    });
    await audit(trx, ctx, 'notification.send', {
      targetType: 'broadcast',
      targetId: newId,
      details: { audience: input.audience, recipients: row.recipients, title: input.title },
    });
    return newId;
  });
  if (input.audience === 'chosen') await deliver(id);
  else deliverInBackground(id);
  return broadcastView(await db('broadcasts').where({ id }).first());
}

// The next accounts to send to, after last_user_id.
function nextBatch(b) {
  const q = b.audience === 'chosen' ? db('users').whereIn('id', chosenIds(b)).whereNot({ status: 'deleted' }) : groupQuery(b.audience);
  return q.where('id', '>', b.last_user_id).where('id', '<=', b.up_to_user_id).orderBy('id').limit(BATCH).pluck('id');
}

async function sendBatch(b, ids) {
  const now = new Date();
  // The list rows and the progress are saved together, so a restart never sends a batch twice.
  await withTx(async (trx) => {
    await trx('notifications').insert(
      ids.map((userId) => ({ user_id: userId, type: TYPE, title: b.title, body: b.body, data: '{}', broadcast_id: b.id, created_at: now })),
    );
    await trx('broadcasts')
      .where({ id: b.id })
      .update({ last_user_id: ids.at(-1), done_count: trx.raw('done_count + ?', [ids.length]) });
  });
  // An open app adds it to the list right away.
  const [rows, unread] = await Promise.all([
    db('notifications').where({ broadcast_id: b.id }).whereIn('user_id', ids),
    db('notifications').whereIn('user_id', ids).whereNull('read_at').groupBy('user_id').select('user_id').count({ n: '*' }),
  ]);
  const unreadBy = new Map(unread.map((r) => [r.user_id, Number(r.n)]));
  for (const n of rows) {
    emitToUser(n.user_id, 'notification.new', { notification: serializeNotification(n), unreadCount: unreadBy.get(n.user_id) ?? 1 });
  }
  const push = await pushToUsers(ids, { title: b.title, body: b.body, data: { type: TYPE } });
  await db('broadcasts')
    .where({ id: b.id })
    .update({
      pushed_count: db.raw('pushed_count + ?', [push.pushed]),
      push_off_count: db.raw('push_off_count + ?', [push.pushOff]),
      no_phone_count: db.raw('no_phone_count + ?', [push.noPhone]),
      push_failed_count: db.raw('push_failed_count + ?', [push.failed]),
    });
}

// Sends what is left of a broadcast. One run per broadcast at a time in this process.
const running = new Set();

async function deliver(id) {
  if (running.has(id)) return;
  running.add(id);
  try {
    for (;;) {
      const b = await db('broadcasts').where({ id }).first();
      if (!b || b.status !== 'sending') return;
      const ids = await nextBatch(b);
      if (!ids.length) {
        await db('broadcasts').where({ id }).update({ status: 'sent', finished_at: new Date() });
        return;
      }
      await sendBatch(b, ids);
    }
  } finally {
    running.delete(id);
  }
}

function deliverInBackground(id) {
  deliver(id).catch((err) => console.error(`[broadcasts] ${toId(PREFIX.broadcast, id)}:`, err));
}

// Every minute: broadcasts still sending that nothing is working on (after a restart or an error).
export async function resumeBroadcasts() {
  const ids = await db('broadcasts').where({ status: 'sending' }).pluck('id');
  for (const id of ids) if (!running.has(id)) deliverInBackground(id);
  return ids.length;
}
