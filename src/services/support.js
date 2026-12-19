// Help & Support: a user (or host) opens a ticket and chats with the SJoy team in it.
// Tickets are open or closed. A new message from either side opens a closed ticket again.
// Users see the team as "SJoy Support"; the panel shows which admin wrote each reply.
// Suspended and blocked accounts can use it too (to ask why), so the routes use requireAuth.
import { db } from '../db/knex.js';
import { validation, notFound, invalidState } from '../lib/errors.js';
import { z, parse } from '../lib/validate.js';
import { parseId, toId, PREFIX } from '../lib/ids.js';
import { withTx } from '../lib/tx.js';
import { pageParams, finishPage, cursorId } from '../lib/pagination.js';
import { iso, loadUsers } from './serializers.js';
import { emitToUser } from './realtime.js';
import { notifyUser } from './notifications.js';
import { SUPPORT_CATEGORIES } from './supportCategories.js';
import { adminUser } from './admin/serializers.js';
import { offsetPage, pageResult, likeEscape } from './admin/paging.js';
import { audit } from './admin/audit.js';

export { SUPPORT_CATEGORIES };

// At most this many open tickets per account, so one problem stays in one ticket.
export const MAX_OPEN_TICKETS = 3;
const TEAM_NAME = 'SJoy Support';
const ADMIN_THREAD = 200;

const textField = (max = 2000) =>
  z
    .string('text is required')
    .max(max, `Message can be at most ${max} characters`)
    .refine((s) => s.trim().length > 0, 'Message cannot be empty');

function ticketIdOf(value) {
  const id = parseId(PREFIX.ticket, value);
  if (!id) throw notFound('Ticket not found');
  return id;
}

// ---------- Serializers ----------

function serializeMessage(m, { forAdmin = false, admins = new Map() } = {}) {
  const o = {
    id: toId(PREFIX.supportMessage, m.id),
    sender: m.sender,
    senderName: m.sender === 'admin' ? TEAM_NAME : null,
    text: m.text,
    createdAt: iso(m.created_at),
  };
  if (forAdmin) {
    const a = m.admin_id ? admins.get(m.admin_id) : null;
    o.admin = a ? { id: toId(PREFIX.admin, a.id), name: a.name } : null;
  }
  return o;
}

const preview = (m) => (m ? { sender: m.sender, text: m.text.length > 120 ? `${m.text.slice(0, 120)}…` : m.text, createdAt: iso(m.created_at) } : null);

function serializeTicket(t, { lastMessage = null, unread = 0 } = {}) {
  return {
    id: toId(PREFIX.ticket, t.id),
    subject: t.subject,
    category: t.category,
    status: t.status,
    lastMessage: preview(lastMessage),
    unreadCount: unread,
    createdAt: iso(t.created_at),
    lastMessageAt: iso(t.last_message_at),
    closedAt: iso(t.closed_at),
    closedBy: t.closed_by ?? null,
  };
}

// Last message and unread count (messages from the other side) for each ticket, in two queries.
async function ticketExtras(tickets, side) {
  if (!tickets.length) return { last: new Map(), unread: new Map() };
  const ids = tickets.map((t) => t.id);
  const lastIds = db('support_messages').whereIn('ticket_id', ids).groupBy('ticket_id').max({ id: 'id' });
  const lastRows = await db('support_messages').whereIn('id', db.select('id').from(lastIds.as('x')));
  const readCol = side === 'user' ? 't.user_read_message_id' : 't.admin_read_message_id';
  const other = side === 'user' ? 'admin' : 'user';
  const unreadRows = await db('support_messages as m')
    .join('support_tickets as t', 't.id', 'm.ticket_id')
    .whereIn('m.ticket_id', ids)
    .where('m.sender', other)
    .whereRaw(`m.id > ${readCol}`)
    .groupBy('m.ticket_id')
    .select('m.ticket_id')
    .count({ n: '*' });
  return {
    last: new Map(lastRows.map((m) => [m.ticket_id, m])),
    unread: new Map(unreadRows.map((r) => [r.ticket_id, Number(r.n)])),
  };
}

async function ticketView(t, side = 'user') {
  const { last, unread } = await ticketExtras([t], side);
  return serializeTicket(t, { lastMessage: last.get(t.id), unread: unread.get(t.id) ?? 0 });
}

// ---------- App ----------

async function myTicket(user, idParam) {
  const t = await db('support_tickets').where({ id: ticketIdOf(idParam) }).first();
  if (!t || t.user_id !== user.id) throw notFound('Ticket not found');
  return t;
}

// GET /support/tickets?status=open|closed&cursor=&limit= . Newest ticket first.
export async function listMyTickets(user, query) {
  const { limit, cursor } = pageParams(query, { defaultLimit: 20, maxLimit: 50 });
  const status = query.status ?? '';
  if (status && !['open', 'closed'].includes(status)) throw validation('status must be open or closed');
  const q = db('support_tickets').where({ user_id: user.id }).orderBy('id', 'desc').limit(limit + 1);
  if (status) q.where({ status });
  const before = cursorId(cursor);
  if (before) q.where('id', '<', before);
  const page = finishPage(await q, limit, (t) => ({ id: t.id }));
  const { last, unread } = await ticketExtras(page.items, 'user');
  return {
    items: page.items.map((t) => serializeTicket(t, { lastMessage: last.get(t.id), unread: unread.get(t.id) ?? 0 })),
    nextCursor: page.nextCursor,
  };
}

const createSchema = z.object({
  subject: z.string('subject is required').trim().min(3, 'Subject must be at least 3 characters').max(120, 'Subject can be at most 120 characters'),
  category: z.enum(SUPPORT_CATEGORIES, `category must be ${SUPPORT_CATEGORIES.join(', ')}`),
  message: z
    .string('message is required')
    .max(2000, 'Message can be at most 2000 characters')
    .refine((s) => s.trim().length >= 5, 'Describe the problem (at least 5 characters)'),
});

// POST /support/tickets: the ticket with its first message.
export async function createTicket(user, body) {
  const input = parse(createSchema, body);
  const id = await withTx(async (trx) => {
    await trx('users').where({ id: user.id }).forUpdate().first('id');
    const { n } = await trx('support_tickets').where({ user_id: user.id, status: 'open' }).count({ n: '*' }).first();
    if (Number(n) >= MAX_OPEN_TICKETS) {
      throw invalidState(`You already have ${MAX_OPEN_TICKETS} open tickets. Write in one of them, or close one first.`);
    }
    const now = new Date();
    const [ticketId] = await trx('support_tickets').insert({
      user_id: user.id,
      subject: input.subject,
      category: input.category,
      status: 'open',
      last_sender: 'user',
      last_message_at: now,
      created_at: now,
    });
    const [msgId] = await trx('support_messages').insert({ ticket_id: ticketId, sender: 'user', text: input.message.trim(), created_at: now });
    await trx('support_tickets').where({ id: ticketId }).update({ user_read_message_id: msgId });
    return ticketId;
  });
  return ticketView(await db('support_tickets').where({ id }).first());
}

// GET /support/tickets/:id
export async function getMyTicket(user, idParam) {
  return ticketView(await myTicket(user, idParam));
}

// GET /support/tickets/:id/messages?cursor=&limit= . Newest first, like chat.
export async function listTicketMessages(user, idParam, query) {
  const t = await myTicket(user, idParam);
  const { limit, cursor } = pageParams(query, { defaultLimit: 30, maxLimit: 100 });
  const q = db('support_messages').where({ ticket_id: t.id }).orderBy('id', 'desc').limit(limit + 1);
  const before = cursorId(cursor);
  if (before) q.where('id', '<', before);
  const page = finishPage(await q, limit, (m) => ({ id: m.id }));
  return { items: page.items.map((m) => serializeMessage(m)), nextCursor: page.nextCursor };
}

// Saves a message and moves the ticket on. Returns [ticketRow, messageRow, reopened].
async function addMessage(ticketId, { sender, adminId = null, text }) {
  return withTx(async (trx) => {
    const t = await trx('support_tickets').where({ id: ticketId }).forUpdate().first();
    if (!t) throw notFound('Ticket not found');
    const now = new Date();
    const [msgId] = await trx('support_messages').insert({ ticket_id: t.id, sender, admin_id: adminId, text: text.trim(), created_at: now });
    const reopened = t.status === 'closed';
    await trx('support_tickets')
      .where({ id: t.id })
      .update({
        status: 'open',
        last_sender: sender,
        last_message_at: now,
        // Writing means you have read everything before it.
        [sender === 'user' ? 'user_read_message_id' : 'admin_read_message_id']: msgId,
        ...(reopened ? { closed_at: null, closed_by: null, closed_by_admin_id: null } : {}),
      });
    return [await trx('support_tickets').where({ id: t.id }).first(), await trx('support_messages').where({ id: msgId }).first(), reopened];
  });
}

// POST /support/tickets/:id/messages. Writing in a closed ticket opens it again.
export async function sendTicketMessage(user, idParam, body) {
  const t = await myTicket(user, idParam);
  const { text } = parse(z.object({ text: textField() }), body);
  const [ticket, msg] = await addMessage(t.id, { sender: 'user', text });
  const message = serializeMessage(msg);
  // The user's other phones.
  emitToUser(user.id, 'support.message', { ticketId: toId(PREFIX.ticket, ticket.id), message });
  return message;
}

// POST /support/tickets/:id/read: every reply so far is read.
export async function markTicketRead(user, idParam) {
  const t = await myTicket(user, idParam);
  const last = await db('support_messages').where({ ticket_id: t.id }).max({ id: 'id' }).first();
  if (last?.id) {
    await db('support_tickets').where({ id: t.id }).where('user_read_message_id', '<', last.id).update({ user_read_message_id: last.id });
  }
  return { ok: true };
}

// POST /support/tickets/:id/close: the user says it is solved.
export async function closeMyTicket(user, idParam) {
  const t = await myTicket(user, idParam);
  if (t.status === 'closed') throw invalidState('This ticket is already closed');
  await db('support_tickets').where({ id: t.id, status: 'open' }).update({ status: 'closed', closed_by: 'user', closed_at: new Date() });
  return ticketView(await db('support_tickets').where({ id: t.id }).first());
}

// ---------- Admin ----------

async function adminTicketItems(rows) {
  const { last, unread } = await ticketExtras(rows, 'admin');
  const users = await loadUsers(db, rows.map((t) => t.user_id));
  const closers = await adminsById(rows.map((t) => t.closed_by_admin_id));
  return rows.map((t) => adminTicket(t, { users, closers, last: last.get(t.id), unread: unread.get(t.id) ?? 0 }));
}

async function adminsById(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const rows = await db('admins').whereIn('id', unique).select('id', 'name');
  return new Map(rows.map((a) => [a.id, a]));
}

function adminTicket(t, { users, closers, last, unread }) {
  const u = users.get(t.user_id);
  const closer = t.closed_by_admin_id ? closers.get(t.closed_by_admin_id) : null;
  return {
    ...serializeTicket(t, { lastMessage: last, unread }),
    user: { id: toId(PREFIX.user, t.user_id), displayName: u?.display_name ?? '', status: u?.status ?? null, isHost: u?.host_verification === 'approved' },
    // Open, and the user wrote last: the team owes a reply.
    waitingForReply: t.status === 'open' && t.last_sender === 'user',
    closedByAdmin: closer ? { id: toId(PREFIX.admin, closer.id), name: closer.name } : null,
  };
}

// GET /admin/support/tickets?status=open|closed|all&waiting=true&category=&user=&q=&page=&limit=
// Open: tickets waiting for a reply first, oldest wait first. Others: latest message first.
export async function adminListTickets(query) {
  const { page, limit, offset } = offsetPage(query);
  const status = query.status || 'open';
  if (!['open', 'closed', 'all'].includes(status)) throw validation('status must be open, closed or all');
  const q = db('support_tickets as t').leftJoin('users as u', 'u.id', 't.user_id').select('t.*');
  if (status !== 'all') q.where('t.status', status);
  if (query.waiting === 'true') q.where({ 't.status': 'open', 't.last_sender': 'user' });
  else if (query.waiting && query.waiting !== 'false') throw validation('waiting must be true or false');
  if (query.category) {
    if (!SUPPORT_CATEGORIES.includes(query.category)) throw validation('Unknown category');
    q.where('t.category', query.category);
  }
  if (query.user) {
    const userId = parseId(PREFIX.user, query.user);
    if (!userId) throw validation('user must look like usr_5');
    q.where('t.user_id', userId);
  }
  const text = String(query.q ?? '').trim().slice(0, 80);
  if (text) {
    const ticketId = parseId(PREFIX.ticket, text);
    const userId = parseId(PREFIX.user, text);
    if (ticketId) q.where('t.id', ticketId);
    else if (userId) q.where('t.user_id', userId);
    else {
      const like = `%${likeEscape(text)}%`;
      q.where((w) => w.where('t.subject', 'like', like).orWhere('u.display_name', 'like', like).orWhere('u.phone', 'like', like));
    }
  }
  const [{ total }] = await q.clone().clearSelect().count({ total: '*' });
  if (status === 'open') q.orderByRaw("t.last_sender = 'user' DESC").orderBy('t.last_message_at', 'asc');
  else q.orderBy('t.last_message_at', 'desc');
  const rows = await q.limit(limit).offset(offset);
  return pageResult(await adminTicketItems(rows), { page, limit, total });
}

async function adminTicketDetail(t) {
  const [item] = await adminTicketItems([t]);
  const u = await db('users').where({ id: t.user_id }).first();
  const rows = await db('support_messages').where({ ticket_id: t.id }).orderBy('id', 'desc').limit(ADMIN_THREAD + 1);
  const shown = rows.slice(0, ADMIN_THREAD).reverse();
  const admins = await adminsById(shown.map((m) => m.admin_id));
  return {
    ticket: item,
    user: u ? adminUser(u) : null,
    messages: shown.map((m) => serializeMessage(m, { forAdmin: true, admins })),
    hasOlder: rows.length > ADMIN_THREAD,
  };
}

async function findTicket(idParam) {
  const t = await db('support_tickets').where({ id: ticketIdOf(idParam) }).first();
  if (!t) throw notFound('Ticket not found');
  return t;
}

// GET /admin/support/tickets/:id. Opening it marks the user's messages read for the team.
export async function adminGetTicket(idParam) {
  const t = await findTicket(idParam);
  const last = await db('support_messages').where({ ticket_id: t.id }).max({ id: 'id' }).first();
  if (last?.id && last.id > t.admin_read_message_id) {
    await db('support_tickets').where({ id: t.id }).where('admin_read_message_id', '<', last.id).update({ admin_read_message_id: last.id });
    t.admin_read_message_id = last.id;
  }
  return adminTicketDetail(t);
}

// How long a reply waits to hear from Firebase, so the panel can say whether the phone got a push.
const PUSH_WAIT_MS = 5000;

function within(promise, ms) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(resolve, ms, null);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// What happened to the push of a reply (pushToUser's result), for the admin.
function pushOutcome(r) {
  if (!r) return { status: 'pending', devices: 0 };
  if (!r.pushEnabled) return { status: 'push_off', devices: 0 };
  if (!r.firebase) return { status: 'not_configured', devices: r.devices };
  if (!r.devices) return { status: 'no_device', devices: 0 };
  return { status: r.sent > 0 ? 'sent' : 'failed', devices: r.sent > 0 ? r.sent : r.devices };
}

// POST /admin/support/tickets/:id/messages: a reply. The user gets it on the socket, as a push
// and in the notification list. Replying to a closed ticket opens it again.
// The answer adds `push`: whether a phone got the push, and if not, why.
export async function adminReply(ctx, idParam, body) {
  const t = await findTicket(idParam);
  const { text } = parse(z.object({ text: textField() }), body);
  const [ticket, msg] = await addMessage(t.id, { sender: 'admin', adminId: ctx.admin.id, text });
  const ticketId = toId(PREFIX.ticket, ticket.id);
  emitToUser(ticket.user_id, 'support.message', { ticketId, message: serializeMessage(msg) });
  const { push } = await notifyUser(ticket.user_id, {
    title: 'Reply from SJoy Support',
    body: msg.text.length > 120 ? `${msg.text.slice(0, 120)}…` : msg.text,
    data: { type: 'support.reply', ticketId },
  });
  const [detail, pushed] = await Promise.all([adminTicketDetail(ticket), within(push, PUSH_WAIT_MS)]);
  return { ...detail, push: pushOutcome(pushed) };
}

async function setStatus(ctx, idParam, status) {
  const t = await findTicket(idParam);
  if (t.status === status) throw invalidState(`This ticket is already ${status}`);
  const now = new Date();
  await withTx(async (trx) => {
    const done = await trx('support_tickets')
      .where({ id: t.id, status: t.status })
      .update(
        status === 'closed'
          ? { status, closed_by: 'admin', closed_by_admin_id: ctx.admin.id, closed_at: now }
          : { status, closed_by: null, closed_by_admin_id: null, closed_at: null },
      );
    if (!done) throw invalidState('This ticket changed just now. Reload the page.');
    await audit(trx, ctx, status === 'closed' ? 'support.close' : 'support.reopen', {
      targetType: 'ticket',
      targetId: t.id,
      details: { user: toId(PREFIX.user, t.user_id), subject: t.subject },
    });
  });
  const ticket = await db('support_tickets').where({ id: t.id }).first();
  const ticketId = toId(PREFIX.ticket, ticket.id);
  emitToUser(ticket.user_id, 'support.ticket', { ticket: await ticketView(ticket) });
  if (status === 'closed') {
    await notifyUser(ticket.user_id, {
      title: 'Support ticket closed',
      body: `Your ticket "${ticket.subject}" was closed. Write in it again if you still need help.`,
      data: { type: 'support.closed', ticketId },
    });
  }
  return adminTicketDetail(ticket);
}

// POST /admin/support/tickets/:id/close and /reopen
export const adminCloseTicket = (ctx, idParam) => setStatus(ctx, idParam, 'closed');
export const adminReopenTicket = (ctx, idParam) => setStatus(ctx, idParam, 'open');
