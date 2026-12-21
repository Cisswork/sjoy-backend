import { db } from '../../db/knex.js';
import { invalidState, notFound, validation } from '../../lib/errors.js';
import { z, parse } from '../../lib/validate.js';
import { parseId, PREFIX } from '../../lib/ids.js';
import { withTx } from '../../lib/tx.js';
import { loadUsers, isVipActive, iso, FRAMES } from '../serializers.js';
import { getSettings } from '../settings.js';
import { lockUser } from '../wallet.js';
import { recomputeAvailability } from '../availability.js';
import { endUserActivity } from '../presence.js';
import { disconnectUser } from '../realtime.js';
import { notifyUser } from '../notifications.js';
import { adminCall, adminLedger, adminOrder, adminReport, adminUser, adminUserDetail } from './serializers.js';
import { audit, lastStatusChange } from './audit.js';
import { likeEscape, offsetPage, pageResult } from './paging.js';

// Statuses an admin can set. 'deleted' is only set by the owner (DELETE /me) and can be filtered on.
export const USER_STATUSES = Object.freeze(['active', 'suspended', 'blocked']);
const LISTED_STATUSES = Object.freeze([...USER_STATUSES, 'deleted']);
const USER_TYPES = Object.freeze(['user', 'host', 'applicant']);

export function userIdParam(value) {
  const id = parseId(PREFIX.user, value);
  if (!id) throw notFound('User not found');
  return id;
}

async function mustExist(id) {
  const u = await db('users').where({ id }).first();
  if (!u) throw notFound('User not found');
  return u;
}

// Search by usr_ id, phone digits (with or without country code) or name.
export function applyUserSearch(q, raw, { col = 'u', nameCols = [`${col}.display_name`] } = {}) {
  const text = String(raw ?? '').trim();
  if (!text) return;
  if (text.length > 80) throw validation('Search text is too long');
  const id = parseId(PREFIX.user, text);
  if (id) {
    q.where(`${col}.id`, id);
    return;
  }
  const digits = text.replace(/[\s+\-()]/g, '');
  if (/^\d+$/.test(digits)) {
    q.where((w) => {
      w.where(`${col}.phone`, 'like', `%${digits}%`)
        .orWhereRaw(`CONCAT(${col}.dial_code, ${col}.phone) LIKE ?`, [`${digits}%`])
        .orWhere(`${col}.deleted_phone`, 'like', `%${digits}%`);
      if (digits.length <= 9) w.orWhere(`${col}.id`, Number(digits));
    });
    return;
  }
  const pattern = `%${likeEscape(text)}%`;
  q.where((w) => nameCols.forEach((c) => w.orWhere(c, 'like', pattern)));
}

// GET /admin/users?q=&status=&type=&vip=&page=&limit=
export async function listUsers(query) {
  const { page, limit, offset } = offsetPage(query);
  const q = db('users as u');
  applyUserSearch(q, query.q);
  if (query.status) {
    if (!LISTED_STATUSES.includes(query.status)) throw validation('status must be active, suspended, blocked or deleted');
    q.where('u.status', query.status);
  }
  if (query.type) {
    if (!USER_TYPES.includes(query.type)) throw validation('type must be user, host or applicant');
    if (query.type === 'host') q.where('u.host_verification', 'approved');
    else if (query.type === 'applicant') q.where('u.host_verification', 'pending');
    else q.whereNot('u.host_verification', 'approved');
  }
  if (query.vip !== undefined && query.vip !== '') {
    if (!['true', 'false'].includes(query.vip)) throw validation('vip must be true or false');
    if (query.vip === 'true') q.where('u.vip_expires_at', '>', new Date());
    else q.where((w) => w.whereNull('u.vip_expires_at').orWhere('u.vip_expires_at', '<=', new Date()));
  }
  const [{ total }] = await q.clone().count({ total: '*' });
  const rows = await q.select('u.*').orderBy('u.id', 'desc').limit(limit).offset(offset);
  return pageResult(rows.map(adminUser), { page, limit, total });
}

const num = async (query) => {
  const row = await query;
  return Number(Object.values(row ?? {})[0] ?? 0);
};

// GET /admin/users/:id
export async function getUser(idParam) {
  const id = userIdParam(idParam);
  const u = await mustExist(id);
  const [coinsPurchased, coinsSpent, amountPaidInr, callsMade, callsReceived, reportsAgainst, reportsFiled, last] =
    await Promise.all([
      num(db('wallet_ledger').where({ user_id: id, type: 'purchase', direction: 'credit', status: 'success' }).sum({ v: 'coins' }).first()),
      num(db('wallet_ledger').where({ user_id: id, direction: 'debit', status: 'success' }).sum({ v: 'coins' }).first()),
      num(db('payment_orders').where({ user_id: id, status: 'paid' }).sum({ v: 'amount_inr' }).first()),
      num(db('calls').where({ caller_id: id }).count({ v: '*' }).first()),
      num(db('calls').where({ callee_id: id }).count({ v: '*' }).first()),
      num(db('reports').where({ subject_user_id: id }).count({ v: '*' }).first()),
      num(db('reports').where({ reporter_id: id }).count({ v: '*' }).first()),
      lastStatusChange(id),
    ]);
  return {
    user: adminUserDetail(u),
    stats: { coinsPurchased, coinsSpent, amountPaidInr, callsMade, callsReceived, reportsAgainst, reportsFiled },
    lastStatusChange: last,
  };
}

async function paged(q, query, map) {
  const { page, limit, offset } = offsetPage(query, { defaultLimit: 20, maxLimit: 100 });
  const [{ total }] = await q.clone().clearSelect().clearOrder().count({ total: '*' });
  const rows = await q.limit(limit).offset(offset);
  return pageResult(await map(rows), { page, limit, total });
}

// GET /admin/users/:id/wallet-ledger
export async function userWalletLedger(idParam, query) {
  const id = userIdParam(idParam);
  await mustExist(id);
  const q = db('wallet_ledger as l')
    .leftJoin('coin_adjustments as ca', (j) => j.on('ca.id', '=', 'l.ref_id').andOn('l.ref_type', '=', db.raw('?', ['adjustment'])))
    .leftJoin('admins as aa', 'aa.id', 'ca.admin_id')
    .where('l.user_id', id)
    .select('l.*', 'ca.reason as adj_reason', 'aa.id as adj_admin_id', 'aa.name as adj_admin_name')
    .orderBy('l.id', 'desc');
  return paged(q, query, (rows) => rows.map(adminLedger));
}

// GET /admin/users/:id/earnings-ledger
export async function userEarningsLedger(idParam, query) {
  const id = userIdParam(idParam);
  await mustExist(id);
  return paged(db('earnings_ledger').where({ user_id: id }).orderBy('id', 'desc'), query, (rows) => rows.map(adminLedger));
}

// GET /admin/users/:id/calls
export async function userCalls(idParam, query) {
  const id = userIdParam(idParam);
  await mustExist(id);
  const q = db('calls')
    .where((w) => w.where('caller_id', id).orWhere('callee_id', id))
    .orderBy('id', 'desc');
  return paged(q, query, async (rows) => {
    const users = await loadUsers(db, rows.flatMap((c) => [c.caller_id, c.callee_id]));
    return rows.map((c) => adminCall(c, id, users));
  });
}

// GET /admin/users/:id/payments
export async function userPayments(idParam, query) {
  const id = userIdParam(idParam);
  await mustExist(id);
  return paged(db('payment_orders').where({ user_id: id }).orderBy('id', 'desc'), query, (rows) => rows.map(adminOrder));
}

// GET /admin/users/:id/reports?side=against|filed
export async function userReports(idParam, query) {
  const id = userIdParam(idParam);
  await mustExist(id);
  const side = query.side || 'against';
  if (!['against', 'filed'].includes(side)) throw validation('side must be against or filed');
  // "About them": every report whose subject is this user (user, call and room reports).
  const q = reportRows().orderBy('r.id', 'desc');
  if (side === 'against') q.where('r.subject_user_id', id);
  else q.where('r.reporter_id', id);
  return paged(q, query, async (rows) => {
    const users = await reportUsers(rows);
    return rows.map((r) => adminReport(r, users));
  });
}

// Reports with the reviewing admin's name, for adminReport().
export const reportRows = () =>
  db('reports as r').leftJoin('admins as a', 'a.id', 'r.reviewed_by').select('r.*', 'a.name as reviewer_name', 'a.email as reviewer_email');

export const reportUsers = (rows) =>
  loadUsers(db, rows.flatMap((r) => [r.reporter_id, r.subject_user_id, r.target_type === 'user' ? r.target_id : null]));

const STATUS_PUSH = Object.freeze({
  active: { title: 'Account active', body: 'Your account is active again.' },
  suspended: { title: 'Account suspended', body: 'Your account has been suspended. Contact support for help.' },
  blocked: { title: 'Account blocked', body: 'Your account has been blocked.' },
});

const statusSchema = z.object({
  status: z.enum(USER_STATUSES, 'status must be active, suspended or blocked'),
  reason: z.string('reason must be text').trim().max(500, 'reason can be at most 500 characters').optional(),
});

// POST /admin/users/:id/status. Suspend/block also ends their calls, room and match search,
// takes a host offline and drops their sockets.
export async function setUserStatus(ctx, idParam, body) {
  const id = userIdParam(idParam);
  const { status, reason = '' } = parse(statusSchema, body);
  if (status !== 'active' && reason.length < 3) throw validation('Write a reason (at least 3 characters)');

  await withTx(async (trx) => {
    const u = await lockUser(trx, id);
    if (!u) throw notFound('User not found');
    if (u.status === 'deleted') throw invalidState('This account was deleted by its owner');
    if (u.status === status) throw invalidState(`This user is already ${status}`);
    const patch = { status, updated_at: new Date() };
    if (status !== 'active') patch.host_online_pref = false;
    await trx('users').where({ id }).update(patch);
    await audit(trx, ctx, 'user.status', {
      targetType: 'user',
      targetId: id,
      details: { before: { status: u.status }, after: { status }, reason: reason || null },
    });
  });

  if (status !== 'active') {
    await endUserActivity(id, { admin: true });
    disconnectUser(id);
    await withTx((trx) => recomputeAvailability(trx, id));
  }
  await notifyUser(id, { ...STATUS_PUSH[status], data: { type: 'account.status', status } });
  return getUser(idParam);
}

// ---------- Frame ----------

const frameSchema = z.object({
  // null takes the frame away (a VIP member then shows the vip frame while the membership runs).
  frame: z.enum(FRAMES, `frame must be ${FRAMES.join(', ')} or null`).nullable(),
});

// POST /admin/users/:id/frame { frame }: the border around the user's picture in the app.
export async function setUserFrame(ctx, idParam, body) {
  const id = userIdParam(idParam);
  const { frame } = parse(frameSchema, body);
  await withTx(async (trx) => {
    const u = await lockUser(trx, id);
    if (!u) throw notFound('User not found');
    if (u.status === 'deleted') throw invalidState('This account was deleted by its owner');
    if ((u.frame ?? null) === frame) throw validation('Nothing changed');
    await trx('users').where({ id }).update({ frame, updated_at: new Date() });
    await audit(trx, ctx, 'user.frame', { targetType: 'user', targetId: id, details: { before: u.frame ?? null, after: frame } });
  });
  return getUser(idParam);
}

// ---------- VIP by hand ----------

const DAY_MS = 86_400_000;

const vipSchema = z.object({
  action: z.enum(['activate', 'deactivate'], 'action must be activate or deactivate'),
  // Only for activate. Default: the VIP validity from settings.
  days: z
    .number({ message: 'days must be a number' })
    .int('days must be a whole number')
    .min(1, 'days must be at least 1')
    .max(3650, 'days can be at most 3,650')
    .optional(),
  reason: z
    .string({ message: 'reason is required' })
    .trim()
    .min(3, 'Write a reason (at least 3 characters)')
    .max(500, 'reason can be at most 500 characters'),
});

// POST /admin/users/:id/vip. Activate adds days to a running membership, or starts one now.
// Deactivate ends it now (it then shows as expired). This is not a payment: the audit log keeps
// who did it, why, and the dates before and after.
export async function setUserVip(ctx, idParam, body) {
  const id = userIdParam(idParam);
  const { action, days, reason } = parse(vipSchema, body);
  if (action === 'deactivate' && days !== undefined) throw validation('days is only used with activate');
  const settings = await getSettings();

  const expiresAt = await withTx(async (trx) => {
    const u = await lockUser(trx, id);
    if (!u) throw notFound('User not found');
    if (u.status === 'deleted') throw invalidState('This account was deleted by its owner');
    const now = new Date();
    const active = isVipActive(u, now);
    let next;
    let addedDays = null;
    if (action === 'activate') {
      addedDays = days ?? settings.vipValidityDays;
      next = new Date((active ? new Date(u.vip_expires_at) : now).getTime() + addedDays * DAY_MS);
    } else {
      if (!active) throw invalidState('This user is not a VIP member');
      next = now;
    }
    await trx('users').where({ id }).update({ vip_expires_at: next, updated_at: now });
    await audit(trx, ctx, 'user.vip', {
      targetType: 'user',
      targetId: id,
      details: {
        action,
        days: addedDays,
        reason,
        before: { vipExpiresAt: iso(u.vip_expires_at) },
        after: { vipExpiresAt: iso(next) },
      },
    });
    return next;
  });

  await notifyUser(
    id,
    action === 'activate'
      ? { title: `${settings.vipName} activated`, body: `Your ${settings.vipName} membership is active.`, data: { type: 'vip', vipExpiresAt: iso(expiresAt) } }
      : { title: `${settings.vipName} ended`, body: `Your ${settings.vipName} membership has ended.`, data: { type: 'vip', vipExpiresAt: iso(expiresAt) } },
  );
  return getUser(idParam);
}
