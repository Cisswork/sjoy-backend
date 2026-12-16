import fs from 'node:fs/promises';
import path from 'node:path';
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import {
  validation,
  notFound,
  invalidState,
  alreadyPending,
  alreadyApproved,
  profileIncomplete,
  ageNotConfirmed,
} from '../lib/errors.js';
import { z, parse } from '../lib/validate.js';
import { parseId } from '../lib/ids.js';
import { withTx } from '../lib/tx.js';
import { sniffType, storeFile } from '../lib/files.js';
import { pageParams, finishPage } from '../lib/pagination.js';
import { account, hostItem, iso } from './serializers.js';
import { lockUser } from './wallet.js';
import { recomputeAvailability } from './availability.js';
import { isBlockedEitherWay } from './blocks.js';
import { pushToUser } from './push.js';
import { emitToUser } from './realtime.js';
import { GENDERS } from './genders.js';

// ---------- Verification ----------

// The ID documents are never sent back: they stay in private storage for the admin review.
function serializeVerification(v) {
  if (!v) return { status: 'none', age: null, fullName: null, gender: null, rejectReason: null, submittedAt: null, reviewedAt: null };
  return {
    status: v.status,
    age: v.age,
    fullName: v.full_name,
    gender: v.gender ?? null,
    rejectReason: v.status === 'rejected' ? v.reject_reason : null,
    submittedAt: iso(v.submitted_at),
    reviewedAt: iso(v.reviewed_at),
  };
}

const latestVerification = (q, userId) => q('host_verifications').where({ user_id: userId }).orderBy('id', 'desc').first();

const applySchema = z.object({
  age: z.preprocess(
    (v) => (v === undefined || v === '' ? undefined : Number(v)),
    z.number().int('Age must be a whole number').min(18, 'You must be 18 or older to become a host').max(80, 'Age can be at most 80'),
  ),
  fullName: z
    .string({ message: 'Full name is required' })
    .trim()
    .min(2, 'Full name must be at least 2 characters')
    .max(64, 'Full name can be at most 64 characters'),
  // Optional; a multipart form sends an empty string when nothing was picked.
  gender: z.preprocess(
    (v) => (v === '' || v === null ? undefined : v),
    z.enum(GENDERS, `gender must be ${GENDERS.join(', ')}`).optional(),
  ),
});

// Who may apply: active (checked by the route), not already pending or approved, with a display
// name and the 18+ confirmation.
function checkCanApply(u) {
  if (u.host_verification === 'pending') throw alreadyPending();
  if (u.host_verification === 'approved') throw alreadyApproved();
  if (!u.display_name?.trim()) throw profileIncomplete();
  if (!u.age_confirmed) throw ageNotConfirmed();
}

function checkDoc(file, field) {
  if (!file) throw validation(`${field} file is required`);
  const kind = sniffType(file.buffer);
  if (!['jpeg', 'png', 'pdf'].includes(kind)) throw validation(`${field} must be a JPEG, PNG or PDF file`);
  return kind === 'jpeg' ? 'jpg' : kind;
}

export async function applyAsHost(user, body, files) {
  checkCanApply(user);
  const { age, fullName, gender } = parse(applySchema, body);
  const identity = files?.identity?.[0];
  const ageProof = files?.ageProof?.[0];
  const identityExt = checkDoc(identity, 'identity');
  const ageProofExt = checkDoc(ageProof, 'ageProof');

  // KYC documents go to private storage. They are never served publicly.
  const dir = `kyc/${user.id}`;
  const stored = [];
  try {
    stored.push(await storeFile(env.privateDir, dir, identityExt, identity.buffer));
    stored.push(await storeFile(env.privateDir, dir, ageProofExt, ageProof.buffer));
    const [identityFile, ageProofFile] = stored;

    await withTx(async (trx) => {
      const u = await lockUser(trx, user.id);
      checkCanApply(u);
      const now = new Date();
      await trx('host_verifications').insert({
        user_id: user.id,
        age,
        full_name: fullName,
        gender: gender ?? null,
        identity_file: identityFile,
        age_proof_file: ageProofFile,
        status: 'pending',
        submitted_at: now,
      });
      await trx('users').where({ id: user.id }).update({ host_verification: 'pending', updated_at: now });
    });
  } catch (err) {
    // No orphaned ID documents on disk when the application is not saved.
    await Promise.all(stored.map((f) => fs.rm(path.join(env.privateDir, f), { force: true }).catch(() => {})));
    throw err;
  }
  return serializeVerification(await latestVerification(db, user.id));
}

export async function getVerification(user) {
  return serializeVerification(await latestVerification(db, user.id));
}

// Admin decision on the pending application (admin panel and dev routes).
// inTx(trx, { user, verification }) runs inside the same transaction, e.g. to write the audit log.
export async function reviewHost(userId, decision, reason = null, { inTx } = {}) {
  let rejectReason = null;
  await withTx(async (trx) => {
    const u = await lockUser(trx, userId);
    if (!u) throw notFound('User not found');
    const v = await latestVerification(trx, userId);
    if (!v || v.status !== 'pending' || u.host_verification !== 'pending') {
      throw invalidState('There is no pending host application');
    }
    const now = new Date();
    if (decision === 'rejected') rejectReason = reason || 'Not approved';
    await trx('host_verifications').where({ id: v.id }).update({ status: decision, reject_reason: rejectReason, reviewed_at: now });
    await trx('users')
      .where({ id: userId })
      .update({ host_verification: decision, host_online_pref: false, updated_at: now });
    await recomputeAvailability(trx, userId);
    if (inTx) await inTx(trx, { user: u, verification: v });
  });
  // The app refreshes GET /host/verification and GET /me on this.
  emitToUser(userId, 'host.verification', decision === 'approved' ? { status: 'approved' } : { status: 'rejected', rejectReason });
  pushToUser(userId, {
    title: decision === 'approved' ? 'You are now a host' : 'Host application update',
    body: decision === 'approved' ? 'Your host application was approved.' : 'Your host application was not approved.',
    data: { type: decision === 'approved' ? 'host.approved' : 'host.rejected' },
  });
  return getVerification({ id: userId });
}

// ---------- Availability ----------

export async function setAvailability(user, body) {
  const { availability } = parse(
    z.object({ availability: z.enum(['online', 'offline'], 'availability must be online or offline') }),
    body,
  );
  await withTx(async (trx) => {
    await lockUser(trx, user.id);
    await trx('users')
      .where({ id: user.id })
      .update({ host_online_pref: availability === 'online', updated_at: new Date() });
    await recomputeAvailability(trx, user.id);
  });
  return account(await db('users').where({ id: user.id }).first());
}

// ---------- Host list ----------

const RANK = "CASE u.availability WHEN 'online' THEN 0 WHEN 'busy' THEN 1 ELSE 2 END";

export async function listHosts(user, query) {
  const { limit, cursor } = pageParams(query, { defaultLimit: 20, maxLimit: 50 });
  const availability = query.availability || null;
  if (availability && !['online', 'offline', 'busy'].includes(availability)) {
    throw validation('availability must be online, offline or busy');
  }

  const q = db('users as u')
    .select('u.*', db.raw(`${RANK} as av_rank`))
    .where({ 'u.host_verification': 'approved', 'u.status': 'active' })
    .whereNot('u.id', user.id)
    .whereNotExists(function () {
      this.select(1)
        .from('blocks as b')
        .whereRaw('((b.blocker_id = ? AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = ?))', [
          user.id,
          user.id,
        ]);
    });
  if (availability) q.where('u.availability', availability);
  if (cursor) {
    if (!Number.isInteger(cursor.r) || !Number.isSafeInteger(cursor.id)) throw validation('Invalid cursor');
    q.whereRaw(`((${RANK}) > ? OR ((${RANK}) = ? AND u.id < ?))`, [cursor.r, cursor.r, cursor.id]);
  }
  const rows = await q.orderByRaw(`${RANK} ASC, u.id DESC`).limit(limit + 1);
  const page = finishPage(rows, limit, (u) => ({ r: Number(u.av_rank), id: u.id }));
  return { items: page.items.map(hostItem), nextCursor: page.nextCursor };
}

export async function getHost(viewer, idParam) {
  const id = parseId('usr', idParam);
  if (!id) throw notFound('Host not found');
  const u = await db('users').where({ id, host_verification: 'approved', status: 'active' }).first();
  // Blocked either way looks the same as missing, like the host list.
  if (!u || (await isBlockedEitherWay(db, viewer.id, id))) throw notFound('Host not found');
  return hostItem(u);
}
