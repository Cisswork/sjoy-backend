import fs from 'node:fs/promises';
import path from 'node:path';
import { db } from '../../db/knex.js';
import { env } from '../../config/env.js';
import { notFound, validation, invalidState } from '../../lib/errors.js';
import { z, parse } from '../../lib/validate.js';
import { parseId, toId, PREFIX } from '../../lib/ids.js';
import { periodStarts } from '../../lib/time.js';
import { withTx } from '../../lib/tx.js';
import { iso } from '../serializers.js';
import { reviewHost } from '../hosts.js';
import { adminUser, adminUserDetail } from './serializers.js';
import { can } from './permissions.js';
import { audit } from './audit.js';
import { applyUserSearch, userIdParam, USER_STATUSES } from './users.js';
import { offsetPage, pageResult } from './paging.js';
import { hostMediaOf } from './hostMedia.js';

const VERIFICATIONS = Object.freeze(['pending', 'approved', 'rejected']);
const AVAILABILITY = Object.freeze(['online', 'offline', 'busy']);
// Optional order of the list: popularity (score, highest first) or rating (best first). Default:
// pending oldest first, the rest newest first.
const SORTS = Object.freeze(['popularity', 'rating']);

export const DOCUMENTS = Object.freeze({
  identity: { column: 'identity_file', label: 'Identity document' },
  'age-proof': { column: 'age_proof_file', label: 'Age proof' },
});
const FILE_TYPES = Object.freeze({ jpg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf' });

function serializeApplication(v, { withDocuments }) {
  return {
    id: toId(PREFIX.verification, v.id),
    status: v.status,
    fullName: v.full_name,
    age: v.age,
    gender: v.gender ?? null,
    rejectReason: v.reject_reason,
    submittedAt: iso(v.submitted_at),
    reviewedAt: iso(v.reviewed_at),
    // The Host Agreement version ticked in this application (null: applied before it was asked).
    agreementVersion: v.agreement_version ?? null,
    agreementAcceptedAt: iso(v.agreement_accepted_at),
    // null when the admin's role may not see ID documents; [] once they were erased (180 days
    // after the account was deleted).
    documents: withDocuments
      ? Object.entries(DOCUMENTS)
          .filter(([, d]) => v[d.column])
          .map(([kind, d]) => ({
          kind,
          label: d.label,
          fileType: path.extname(v[d.column]).toLowerCase() === '.pdf' ? 'pdf' : 'image',
          }))
      : null,
  };
}

// Each user joined with their latest application.
function withLatestApplication(q) {
  return q
    .join(db('host_verifications').select('user_id').max({ vid: 'id' }).groupBy('user_id').as('lv'), 'lv.user_id', 'u.id')
    .join('host_verifications as hv', 'hv.id', 'lv.vid');
}

// GET /admin/hosts?verification=pending|approved|rejected|all&availability=&status=&q=&sort=&page=&limit=
// Pending applications come oldest first (a queue); the rest newest first.
export async function listHostApplications(query) {
  const { page, limit, offset } = offsetPage(query);
  const verification = query.verification || 'pending';
  if (query.sort && !SORTS.includes(query.sort)) throw validation('sort must be popularity or rating');
  if (verification !== 'all' && !VERIFICATIONS.includes(verification)) {
    throw validation('verification must be pending, approved, rejected or all');
  }
  const q = withLatestApplication(db('users as u'));
  if (verification !== 'all') q.where('u.host_verification', verification);
  if (query.availability) {
    if (!AVAILABILITY.includes(query.availability)) throw validation('availability must be online, offline or busy');
    q.where('u.availability', query.availability);
  }
  if (query.status) {
    if (!USER_STATUSES.includes(query.status)) throw validation('status must be active, suspended or blocked');
    q.where('u.status', query.status);
  }
  applyUserSearch(q, query.q, { nameCols: ['u.display_name', 'hv.full_name'] });

  const [{ total }] = await q.clone().count({ total: '*' });
  q.select('u.*', 'hv.id as v_id', 'hv.status as v_status', 'hv.full_name', 'hv.age', 'hv.reject_reason', 'hv.submitted_at', 'hv.reviewed_at');
  if (query.sort === 'popularity') q.orderBy([{ column: 'u.popularity_score', order: 'desc' }, { column: 'u.id', order: 'desc' }]);
  else if (query.sort === 'rating') q.orderByRaw('u.rating_count = 0, u.rating_sum / NULLIF(u.rating_count, 0) DESC, u.rating_count DESC, u.id DESC');
  else if (verification === 'pending') q.orderBy([{ column: 'hv.submitted_at', order: 'asc' }, { column: 'hv.id', order: 'asc' }]);
  else q.orderBy('hv.id', 'desc');
  const rows = await q.limit(limit).offset(offset);

  const items = rows.map((r) => ({
    ...adminUser(r),
    application: {
      id: toId(PREFIX.verification, r.v_id),
      status: r.v_status,
      fullName: r.full_name,
      age: r.age,
      rejectReason: r.reject_reason,
      submittedAt: iso(r.submitted_at),
      reviewedAt: iso(r.reviewed_at),
    },
  }));
  return pageResult(items, { page, limit, total });
}

const num = async (query) => Number(Object.values((await query) ?? {})[0] ?? 0);
const EARN_TYPES = ['call_earn', 'room_entry_earn', 'gift_earn'];

async function hostStats(id) {
  const { monthStart } = periodStarts(new Date(), env.reportingUtcOffsetMinutes);
  const earned = () => db('earnings_ledger').where({ user_id: id, direction: 'credit' }).whereIn('type', EARN_TYPES);
  const [totalEarned, earnedThisMonth, callsAnswered, minutesBilled, roomsHosted, giftsReceived, payoutsPaid, payoutsPending] =
    await Promise.all([
      num(earned().sum({ v: 'coins' }).first()),
      num(earned().where('created_at', '>=', monthStart).sum({ v: 'coins' }).first()),
      num(db('calls').where({ callee_id: id }).whereNotNull('started_at').count({ v: '*' }).first()),
      num(db('calls').where({ callee_id: id }).sum({ v: 'minutes_charged' }).first()),
      num(db('rooms').where({ host_id: id }).count({ v: '*' }).first()),
      num(db('gift_sends').where({ host_id: id }).count({ v: '*' }).first()),
      num(db('payout_requests').where({ host_id: id, status: 'paid' }).sum({ v: 'coins' }).first()),
      num(db('payout_requests').where({ host_id: id, status: 'pending' }).sum({ v: 'coins' }).first()),
    ]);
  return { totalEarned, earnedThisMonth, callsAnswered, minutesBilled, roomsHosted, giftsReceived, payoutsPaid, payoutsPending };
}

const boostSchema = z
  .object({
    // Boosted hosts come first in For you and Popular.
    isBoosted: z.boolean('isBoosted must be true or false'),
    // Added to the popularity score (0 to 20).
    boost: z.number('boost must be a number').int('boost must be a whole number').min(0, 'boost must be 0 to 20').max(20, 'boost must be 0 to 20'),
  })
  .partial()
  .strict();

// POST /admin/hosts/:id/boost { isBoosted?, boost? }. The score itself updates within 15 minutes
// (or now, for the boost value: the score is recalculated right away).
export async function setHostBoost(ctx, idParam, body) {
  const id = userIdParam(idParam);
  const patch = parse(boostSchema, body);
  if (!Object.keys(patch).length) throw validation('Send isBoosted or boost');
  await withTx(async (trx) => {
    const u = await trx('users').where({ id }).forUpdate().first();
    if (!u) throw notFound('User not found');
    if (u.host_verification !== 'approved') throw invalidState('Only approved hosts can be boosted');
    const before = { isBoosted: !!u.is_boosted, boost: u.boost ?? 0 };
    const after = { ...before, ...patch };
    if (before.isBoosted === after.isBoosted && before.boost === after.boost) throw validation('Nothing changed');
    const delta = after.boost - before.boost;
    await trx('users')
      .where({ id })
      .update({
        is_boosted: after.isBoosted,
        boost: after.boost,
        popularity_score: trx.raw('GREATEST(0, popularity_score + ?)', [delta]),
      });
    await audit(trx, ctx, 'host.boost', { targetType: 'user', targetId: id, details: { before, after } });
  });
  return getHostApplication(ctx.admin, idParam);
}

// GET /admin/hosts/:id. 404 when the user never applied.
export async function getHostApplication(admin, idParam) {
  const id = userIdParam(idParam);
  const u = await db('users').where({ id }).first();
  if (!u) throw notFound('User not found');
  const applications = await db('host_verifications').where({ user_id: id }).orderBy('id', 'desc');
  if (!applications.length) throw notFound('This user has not applied to be a host');
  const withDocuments = can(admin.role, 'kyc.documents');
  return {
    user: adminUserDetail(u),
    application: serializeApplication(applications[0], { withDocuments }),
    history: applications.slice(1).map((v) => serializeApplication(v, { withDocuments })),
    stats: { earningsBalance: u.earnings_balance, ...(await hostStats(id)) },
    // Gallery photos and cover video, every status (review them in Host media).
    media: await hostMediaOf(id),
  };
}

// POST /admin/hosts/:id/approve
export async function approveHost(ctx, idParam) {
  const id = userIdParam(idParam);
  await reviewHost(id, 'approved', null, {
    inTx: (trx, { verification }) =>
      audit(trx, ctx, 'host.approve', {
        targetType: 'user',
        targetId: id,
        details: { application: toId(PREFIX.verification, verification.id) },
      }),
  });
  return getHostApplication(ctx.admin, idParam);
}

const rejectSchema = z.object({
  reason: z
    .string({ message: 'reason is required' })
    .trim()
    .min(3, 'Write a reason (at least 3 characters)')
    .max(500, 'reason can be at most 500 characters'),
});

// POST /admin/hosts/:id/reject. The reason is shown to the applicant, who can apply again.
export async function rejectHost(ctx, idParam, body) {
  const id = userIdParam(idParam);
  const { reason } = parse(rejectSchema, body);
  await reviewHost(id, 'rejected', reason, {
    inTx: (trx, { verification }) =>
      audit(trx, ctx, 'host.reject', {
        targetType: 'user',
        targetId: id,
        details: { application: toId(PREFIX.verification, verification.id), reason },
      }),
  });
  return getHostApplication(ctx.admin, idParam);
}

// GET /admin/hosts/:id/kyc/:kycId/:document. Returns the file path; the route streams it.
export async function kycDocument(ctx, idParam, kycParam, kind) {
  const userId = userIdParam(idParam);
  const kycId = parseId(PREFIX.verification, kycParam);
  const doc = DOCUMENTS[kind];
  if (!kycId || !doc) throw notFound('Document not found');
  const v = await db('host_verifications').where({ id: kycId, user_id: userId }).first();
  if (!v || !v[doc.column]) throw notFound('Document not found');

  const base = path.resolve(env.privateDir);
  const file = path.resolve(base, v[doc.column]);
  const type = FILE_TYPES[path.extname(file).slice(1).toLowerCase()];
  if (!file.startsWith(base + path.sep) || !type) throw notFound('Document not found');
  try {
    await fs.access(file);
  } catch {
    throw notFound('The file is missing on the server');
  }
  await audit(db, ctx, 'kyc.document_view', {
    targetType: 'verification',
    targetId: kycId,
    details: { user: toId(PREFIX.user, userId), document: kind },
  });
  return { file, type, name: `${toId(PREFIX.verification, kycId)}-${kind}${path.extname(file)}` };
}
