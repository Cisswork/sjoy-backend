import { db } from '../../db/knex.js';
import { toId, parseId, PREFIX } from '../../lib/ids.js';
import { validation } from '../../lib/errors.js';
import { iso } from '../serializers.js';
import { offsetPage, pageResult } from './paging.js';
import { AUDIT_ACTIONS } from './actions.js';

// Target types and their public id prefix.
const TARGET_PREFIX = Object.freeze({
  user: PREFIX.user,
  admin: PREFIX.admin,
  verification: PREFIX.verification,
  payout: PREFIX.payout,
  package: PREFIX.package,
  gift: PREFIX.gift,
  report: PREFIX.report,
  call: PREFIX.call,
  room: PREFIX.room,
  ticket: PREFIX.ticket,
  broadcast: PREFIX.broadcast,
  media: PREFIX.media,
  banner: PREFIX.banner,
});

export { AUDIT_ACTIONS };

// Writes one audit row. Pass the transaction (trx) when the change runs in one, so both
// are saved together or not at all. ctx is { admin, ip } from the request; admin is null for the CLI.
export async function audit(q, ctx, action, { targetType = null, targetId = null, details = null } = {}) {
  await (q ?? db)('audit_logs').insert({
    admin_id: ctx.admin?.id ?? null,
    action,
    target_type: targetType,
    target_id: targetId,
    details: details === null ? null : JSON.stringify(details),
    ip: String(ctx.ip ?? '').slice(0, 45),
    created_at: new Date(),
  });
}

function parseDetails(text) {
  if (text === null || text === undefined) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function serializeAudit(row) {
  const prefix = TARGET_PREFIX[row.target_type];
  return {
    id: toId(PREFIX.audit, row.id),
    action: row.action,
    admin: row.admin_id ? { id: toId(PREFIX.admin, row.admin_id), name: row.admin_name, email: row.admin_email } : null,
    targetType: row.target_type,
    targetId: row.target_id === null ? null : prefix ? toId(prefix, row.target_id) : String(row.target_id),
    details: parseDetails(row.details),
    ip: row.ip,
    createdAt: iso(row.created_at),
  };
}

const baseQuery = () =>
  db('audit_logs as l')
    .leftJoin('admins as a', 'a.id', 'l.admin_id')
    .select('l.*', 'a.name as admin_name', 'a.email as admin_email');

// GET /admin/audit-logs?action=&target=usr_5&admin=adm_1&page=&limit=
export async function listAudit(query) {
  const { page, limit, offset } = offsetPage(query);
  const q = baseQuery();
  if (query.action) {
    if (!AUDIT_ACTIONS.includes(query.action)) throw validation('Unknown action');
    q.where('l.action', query.action);
  }
  if (query.target) {
    const [type, id] = parseTarget(query.target);
    q.where({ 'l.target_type': type, 'l.target_id': id });
  }
  if (query.admin) {
    const adminId = parseId(PREFIX.admin, query.admin);
    if (!adminId) throw validation('admin must look like adm_1');
    q.where('l.admin_id', adminId);
  }
  const [{ total }] = await q.clone().clearSelect().count({ total: '*' });
  const rows = await q.orderBy('l.id', 'desc').limit(limit).offset(offset);
  return pageResult(rows.map(serializeAudit), { page, limit, total });
}

function parseTarget(value) {
  for (const [type, prefix] of Object.entries(TARGET_PREFIX)) {
    const id = parseId(prefix, value);
    if (id) return [type, id];
  }
  throw validation('target must be an id like usr_5, kyc_3, adm_1, pay_2, pkg_1, gft_1, rpt_4, call_7, room_3 or tkt_2');
}

// The latest status change of a user, for the user detail page.
export async function lastStatusChange(userId) {
  const row = await baseQuery()
    .where({ 'l.action': 'user.status', 'l.target_type': 'user', 'l.target_id': userId })
    .orderBy('l.id', 'desc')
    .first();
  if (!row) return null;
  const a = serializeAudit(row);
  return { status: a.details?.after?.status ?? null, reason: a.details?.reason ?? null, admin: a.admin, at: a.createdAt };
}
