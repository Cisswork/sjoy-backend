import { db } from '../../db/knex.js';
import { notFound, validation } from '../../lib/errors.js';
import { z, parse } from '../../lib/validate.js';
import { parseId, toId, PREFIX } from '../../lib/ids.js';
import { decryptJson } from '../../lib/secretBox.js';
import { iso } from '../serializers.js';
import { settlePayout } from '../earnings.js';
import { adminUser } from './serializers.js';
import { can } from './permissions.js';
import { audit } from './audit.js';
import { applyUserSearch, userIdParam } from './users.js';
import { offsetPage, pageResult } from './paging.js';

const STATUSES = Object.freeze(['pending', 'paid', 'rejected']);
const METHODS = Object.freeze(['upi', 'bank']);

function payoutIdParam(value) {
  const id = parseId(PREFIX.payout, value);
  if (!id) throw notFound('Payout not found');
  return id;
}

// Payout columns are aliased (p_*) so they do not clash with the joined user's columns.
const PAYOUT_COLUMNS = [
  'p.id as p_id',
  'p.host_id as p_host_id',
  'p.coins as p_coins',
  'p.method as p_method',
  'p.status as p_status',
  'p.reject_reason as p_reject_reason',
  'p.reference as p_reference',
  'p.paid_amount_inr as p_paid_amount_inr',
  'p.created_at as p_created_at',
  'p.processed_at as p_processed_at',
  'a.id as a_id',
  'a.name as a_name',
  'a.email as a_email',
];

const baseQuery = () =>
  db('payout_requests as p').join('users as u', 'u.id', 'p.host_id').leftJoin('admins as a', 'a.id', 'p.processed_by');

function serializePayout(r) {
  return {
    id: toId(PREFIX.payout, r.p_id),
    coins: r.p_coins,
    method: r.p_method,
    status: r.p_status,
    rejectReason: r.p_status === 'rejected' ? r.p_reject_reason : null,
    reference: r.p_reference,
    paidAmountInr: r.p_paid_amount_inr,
    processedBy: r.a_id ? { id: toId(PREFIX.admin, r.a_id), name: r.a_name, email: r.a_email } : null,
    createdAt: iso(r.p_created_at),
    processedAt: iso(r.p_processed_at),
  };
}

const withHost = (r) => ({ ...serializePayout(r), host: adminUser(r) });

// GET /admin/payouts?status=pending|paid|rejected|all&method=&q=&host=&page=&limit=
// Waiting requests come oldest first (a queue); the rest newest first.
export async function listPayouts(query) {
  const { page, limit, offset } = offsetPage(query);
  const status = query.status || 'pending';
  if (status !== 'all' && !STATUSES.includes(status)) throw validation('status must be pending, paid, rejected or all');
  const q = baseQuery();
  if (status !== 'all') q.where('p.status', status);
  if (query.method) {
    if (!METHODS.includes(query.method)) throw validation('method must be upi or bank');
    q.where('p.method', query.method);
  }
  if (query.host) q.where('p.host_id', userIdParam(query.host));
  const payoutId = parseId(PREFIX.payout, String(query.q ?? '').trim());
  if (payoutId) q.where('p.id', payoutId);
  else applyUserSearch(q, query.q);

  const [totals] = await q.clone().count({ total: '*' }).sum({ coins: 'p.coins' });
  q.select('u.*', ...PAYOUT_COLUMNS);
  q.orderBy('p.id', status === 'pending' ? 'asc' : 'desc');
  const rows = await q.limit(limit).offset(offset);
  return { ...pageResult(rows.map(withHost), { page, limit, total: totals.total }), totalCoins: Number(totals.coins ?? 0) };
}

async function findPayout(id) {
  const row = await baseQuery().where('p.id', id).first('u.*', ...PAYOUT_COLUMNS);
  if (!row) throw notFound('Payout not found');
  return row;
}

function readDetails(stored) {
  try {
    return decryptJson(stored);
  } catch {
    // Wrong DATA_ENCRYPTION_KEY on this server, or a changed value.
    return null;
  }
}

// GET /admin/payouts/:id. The UPI / bank details only for roles that settle payouts;
// each time they are shown it goes in the audit log.
export async function getPayout(ctx, idParam) {
  const id = payoutIdParam(idParam);
  const row = await findPayout(id);
  const canSee = can(ctx.admin.role, 'payouts.manage');
  let details = null;
  let detailsErased = false;
  if (canSee) {
    const { details: stored } = await db('payout_requests').where({ id }).first('details');
    // Erased 180 days after the host deleted the account.
    detailsErased = stored === '';
    details = detailsErased ? null : readDetails(stored);
    if (!detailsErased) {
      await audit(db, ctx, 'payout.details_view', {
        targetType: 'payout',
        targetId: id,
        details: { host: toId(PREFIX.user, row.p_host_id) },
      });
    }
  }
  const history = await baseQuery()
    .where('p.host_id', row.p_host_id)
    .whereNot('p.id', id)
    .orderBy('p.id', 'desc')
    .limit(10)
    .select('u.*', ...PAYOUT_COLUMNS);
  return {
    payout: serializePayout(row),
    host: adminUser(row),
    details,
    detailsHidden: !canSee,
    detailsErased,
    history: history.map(serializePayout),
  };
}

const paidSchema = z.object({
  reference: z
    .string({ message: 'reference is required' })
    .trim()
    .min(4, 'Enter the UTR or transaction reference')
    .max(100, 'reference can be at most 100 characters')
    .regex(/^[A-Za-z0-9 ./_-]+$/, 'reference can use letters, digits, spaces and . / _ -'),
  amountInr: z
    .number({ message: 'amountInr must be a number' })
    .int('amountInr must be whole rupees')
    .positive('amountInr must be more than 0')
    .max(10_000_000, 'amountInr is too large'),
  note: z.string('note must be text').trim().max(500, 'note can be at most 500 characters').optional(),
});

// POST /admin/payouts/:id/paid. Records a payout sent outside the app (bank or UPI).
export async function markPayoutPaid(ctx, idParam, body) {
  const id = payoutIdParam(idParam);
  const { reference, amountInr, note = '' } = parse(paidSchema, body);
  await settlePayout(id, 'paid', null, {
    reference,
    amountInr,
    adminId: ctx.admin.id,
    inTx: (trx, p) =>
      audit(trx, ctx, 'payout.paid', {
        targetType: 'payout',
        targetId: id,
        details: { host: toId(PREFIX.user, p.host_id), coins: p.coins, amountInr, reference, note: note || null },
      }),
  });
  return { payout: serializePayout(await findPayout(id)) };
}

const rejectSchema = z.object({
  reason: z
    .string({ message: 'reason is required' })
    .trim()
    .min(3, 'Write a reason (at least 3 characters)')
    .max(500, 'reason can be at most 500 characters'),
});

// POST /admin/payouts/:id/reject. The coins go back to the host's earnings; the host sees the reason.
export async function rejectPayout(ctx, idParam, body) {
  const id = payoutIdParam(idParam);
  const { reason } = parse(rejectSchema, body);
  await settlePayout(id, 'rejected', reason, {
    adminId: ctx.admin.id,
    inTx: (trx, p) =>
      audit(trx, ctx, 'payout.reject', {
        targetType: 'payout',
        targetId: id,
        details: { host: toId(PREFIX.user, p.host_id), coins: p.coins, reason },
      }),
  });
  return { payout: serializePayout(await findPayout(id)) };
}
