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
import { notifyUser } from './notifications.js';
import { emitToUser } from './realtime.js';
import { GENDERS } from './genders.js';
import { hostAgreementVersion } from './legal.js';
import { getSettings } from './settings.js';
import { approvedMedia, mediaOf } from './hostMedia.js';

// ---------- Verification ----------

// The ID documents are never sent back: they stay in private storage for the admin review.
// agreement*: the Host Agreement this account accepted (when applying, or again later);
// mustAcceptAgreement: a pending or approved host has not accepted the current version (a newer one is
// out, or they applied before the agreement existed) -> POST /host/agreement-acceptance. Without an
// application, or after a rejection, the next application form accepts it.
const HOST_SIDE = ['pending', 'approved'];
function serializeVerification(v, u) {
  const agreement = {
    agreementVersion: u?.host_agreement_version ?? null,
    agreementAcceptedAt: iso(u?.host_agreement_accepted_at),
    currentAgreementVersion: hostAgreementVersion(),
    mustAcceptAgreement: !!v && HOST_SIDE.includes(v.status) && (u?.host_agreement_version ?? 0) < hostAgreementVersion(),
  };
  if (!v) return { status: 'none', age: null, fullName: null, gender: null, rejectReason: null, submittedAt: null, reviewedAt: null, ...agreement };
  return {
    status: v.status,
    age: v.age,
    fullName: v.full_name,
    gender: v.gender ?? null,
    rejectReason: v.status === 'rejected' ? v.reject_reason : null,
    submittedAt: iso(v.submitted_at),
    reviewedAt: iso(v.reviewed_at),
    ...agreement,
  };
}

const agreementColumns = ['host_agreement_version', 'host_agreement_accepted_at'];
const verificationOf = async (userId) =>
  serializeVerification(await latestVerification(db, userId), await db('users').where({ id: userId }).first(agreementColumns));

// A multipart form sends text: "true" (or a JSON true) means the box was ticked.
const ticked = (v) => v === true || v === 'true' || v === '1' || v === 'on';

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
  // "I agree to the Host Agreement". Must be ticked.
  agreementAccepted: z.any().refine(ticked, 'Please accept the Host Agreement to apply'),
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
        agreement_version: hostAgreementVersion(),
        agreement_accepted_at: now,
      });
      await trx('users').where({ id: user.id }).update({
        host_verification: 'pending',
        host_agreement_version: hostAgreementVersion(),
        host_agreement_accepted_at: now,
        updated_at: now,
      });
    });
  } catch (err) {
    // No orphaned ID documents on disk when the application is not saved.
    await Promise.all(stored.map((f) => fs.rm(path.join(env.privateDir, f), { force: true }).catch(() => {})));
    throw err;
  }
  return verificationOf(user.id);
}

export async function getVerification(user) {
  return verificationOf(user.id);
}

// POST /host/agreement-acceptance: accepts the current Host Agreement again (after an admin
// published a new version). For accounts that applied; accepting the same version changes nothing.
export async function acceptHostAgreement(user, body) {
  parse(z.object({ accepted: z.literal(true, 'accepted must be true') }), body);
  if (!HOST_SIDE.includes(user.host_verification)) throw invalidState('Accept the Host Agreement in the host application');
  if ((user.host_agreement_version ?? 0) < hostAgreementVersion()) {
    const now = new Date();
    await db('users').where({ id: user.id }).update({ host_agreement_version: hostAgreementVersion(), host_agreement_accepted_at: now, updated_at: now });
  }
  return verificationOf(user.id);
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
      .update({
        host_verification: decision,
        host_online_pref: false,
        // The app's New tab shows hosts approved in the last newHostDays days.
        ...(decision === 'approved' ? { host_approved_at: now } : {}),
        updated_at: now,
      });
    await recomputeAvailability(trx, userId);
    if (inTx) await inTx(trx, { user: u, verification: v });
  });
  // The app refreshes GET /host/verification and GET /me on this.
  emitToUser(userId, 'host.verification', decision === 'approved' ? { status: 'approved' } : { status: 'rejected', rejectReason });
  await notifyUser(userId, {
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

// Hosts the viewer may see: approved, active, not the viewer, not blocked either way.
function visibleHosts(viewerId) {
  return db('users as u')
    .where({ 'u.host_verification': 'approved', 'u.status': 'active' })
    .whereNot('u.id', viewerId)
    .whereNotExists(function () {
      this.select(1)
        .from('blocks as b')
        .whereRaw('((b.blocker_id = ? AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = ?))', [
          viewerId,
          viewerId,
        ]);
    });
}

// Full years from `since` to `now`.
function yearsBetween(since, now) {
  const s = new Date(since);
  let years = now.getUTCFullYear() - s.getUTCFullYear();
  if (now.getUTCMonth() < s.getUTCMonth() || (now.getUTCMonth() === s.getUTCMonth() && now.getUTCDate() < s.getUTCDate())) years -= 1;
  return Math.max(0, years);
}

// The age each host typed in their approved application, plus the full years since they applied,
// so it does not stay stuck. Hosts without an approved application are left out.
async function hostAges(ids, now = new Date()) {
  if (!ids.length) return new Map();
  const rows = await db('host_verifications')
    .where({ status: 'approved' })
    .whereIn('user_id', ids)
    .orderBy('id', 'desc')
    .select('user_id', 'age', 'submitted_at');
  const ages = new Map();
  for (const v of rows) {
    if (!ages.has(v.user_id)) ages.set(v.user_id, v.age + yearsBetween(v.submitted_at, now));
  }
  return ages;
}

async function hostItems(viewerId, rows) {
  const ids = rows.map((u) => u.id);
  const [favorites, ages, media] = await Promise.all([
    ids.length
      ? db('host_favorites').where({ user_id: viewerId }).whereIn('host_id', ids).pluck('host_id').then((x) => new Set(x))
      : new Set(),
    hostAges(ids),
    approvedMedia(ids),
  ]);
  return rows.map((u) => hostItem(u, { isFavorite: favorites.has(u.id), age: ages.get(u.id), media: mediaOf(media, u.id) }));
}

// A host object for match offers and similar single-host payloads (no favorite flag).
export async function hostCard(u) {
  const [ages, media] = await Promise.all([hostAges([u.id]), approvedMedia([u.id])]);
  return hostItem(u, { age: ages.get(u.id), media: mediaOf(media, u.id) });
}

// Treats LIKE wildcards in a search as plain text.
const likeText = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

// The app's tabs. live: online now. foryou: online first, then boosted, then by popularity.
// popular: approved more than newHostDays ago, boosted first, then by popularity.
// new: approved in the last newHostDays days, newest first.
export const FEEDS = Object.freeze(['live', 'foryou', 'popular', 'new']);

const listQuerySchema = z.object({
  feed: z.enum(FEEDS, `feed must be ${FEEDS.join(', ')}`).optional(),
  availability: z.enum(['online', 'offline', 'busy'], 'availability must be online, offline or busy').optional(),
  gender: z.enum(GENDERS, `gender must be ${GENDERS.join(', ')}`).optional(),
  q: z.string('q must be text').trim().max(32, 'q can be at most 32 characters').optional(),
});

// Empty query values (?gender=) mean "no filter".
const filledOnly = (query) =>
  Object.fromEntries(['feed', 'availability', 'gender', 'q'].filter((k) => query[k] !== undefined && query[k] !== '').map((k) => [k, query[k]]));

export async function listHosts(user, query) {
  const { limit, cursor } = pageParams(query, { defaultLimit: 20, maxLimit: 50 });
  const { feed, availability, gender, q: search } = parse(listQuerySchema, filledOnly(query));

  const q = visibleHosts(user.id).select('u.*', db.raw(`${RANK} as av_rank`));
  if (availability) q.where('u.availability', availability);
  if (gender) q.where('u.gender', gender);
  if (search) q.whereRaw('u.display_name LIKE ?', [`%${likeText(search)}%`]);
  if (feed) return feedPage(user, q, feed, limit, cursor);
  if (cursor) {
    if (!Number.isInteger(cursor.r) || !Number.isSafeInteger(cursor.id)) throw validation('Invalid cursor');
    q.whereRaw(`((${RANK}) > ? OR ((${RANK}) = ? AND u.id < ?))`, [cursor.r, cursor.r, cursor.id]);
  }
  const rows = await q.orderByRaw(`${RANK} ASC, u.id DESC`).limit(limit + 1);
  const page = finishPage(rows, limit, (u) => ({ r: Number(u.av_rank), id: u.id }));
  return { items: await hostItems(user.id, page.items), nextCursor: page.nextCursor };
}

// A feed is ordered by values that change every few minutes (popularity, online), so its cursor is
// a position: { f: feed, o: offset }. A host may move between pages; the app sorts its copy too.
async function feedPage(user, q, feed, limit, cursor) {
  let offset = 0;
  if (cursor) {
    if (cursor.f !== feed || !Number.isSafeInteger(cursor.o) || cursor.o < 0) throw validation('Invalid cursor');
    offset = cursor.o;
  }
  const { newHostDays } = await getSettings();
  const since = new Date(Date.now() - newHostDays * 86_400_000);
  if (feed === 'live') q.where('u.availability', 'online').orderByRaw('u.is_boosted DESC, u.popularity_score DESC, u.id DESC');
  else if (feed === 'foryou') q.orderByRaw(`${RANK} ASC, u.is_boosted DESC, u.popularity_score DESC, u.id DESC`);
  else if (feed === 'popular') {
    q.where((w) => w.whereNull('u.host_approved_at').orWhere('u.host_approved_at', '<=', since)).orderByRaw('u.is_boosted DESC, u.popularity_score DESC, u.id DESC');
  } else q.where('u.host_approved_at', '>', since).orderByRaw('u.host_approved_at DESC, u.id DESC');
  const rows = await q.limit(limit + 1).offset(offset);
  const page = finishPage(rows, limit, () => ({ f: feed, o: offset + limit }));
  return { items: await hostItems(user.id, page.items), nextCursor: page.nextCursor };
}

// A host's own profile works too, so a host can see how it looks.
export async function getHost(viewer, idParam) {
  const id = parseId('usr', idParam);
  if (!id) throw notFound('Host not found');
  const u = await db('users').where({ id, host_verification: 'approved', status: 'active' }).first();
  // Blocked either way looks the same as missing, like the host list.
  if (!u || (await isBlockedEitherWay(db, viewer.id, id))) throw notFound('Host not found');
  const [favorite, ages, media, calls] = await Promise.all([
    db('host_favorites').where({ user_id: viewer.id, host_id: id }).first('host_id'),
    hostAges([id]),
    approvedMedia([id]),
    // Calls that were answered, as caller or callee (random matches included).
    db('calls')
      .where((w) => w.where('caller_id', id).orWhere('callee_id', id))
      .whereNotNull('started_at')
      .count({ n: '*' })
      .first(),
  ]);
  return { ...hostItem(u, { isFavorite: !!favorite, age: ages.get(id), media: mediaOf(media, id) }), totalCalls: Number(calls?.n ?? 0) };
}

// ---------- Favorites ----------

function hostIdFrom(param) {
  const id = parseId('usr', param);
  if (!id) throw notFound('Host not found');
  return id;
}

// Saving twice is fine.
export async function addFavorite(user, idParam) {
  const id = hostIdFrom(idParam);
  if (id === user.id) throw validation('You cannot add yourself to favorites');
  if (!(await visibleHosts(user.id).where('u.id', id).first('u.id'))) throw notFound('Host not found');
  await db('host_favorites').insert({ user_id: user.id, host_id: id, created_at: new Date() }).onConflict(['user_id', 'host_id']).ignore();
  return { ok: true, isFavorite: true };
}

// Removing one that is not saved is fine.
export async function removeFavorite(user, idParam) {
  const id = hostIdFrom(idParam);
  await db('host_favorites').where({ user_id: user.id, host_id: id }).del();
  return { ok: true, isFavorite: false };
}

// Newest saved first. Hosts that are hidden now (blocked, suspended, no longer hosts) are left out
// but stay saved, so they come back if that changes.
export async function listFavorites(user, query) {
  const { limit, cursor } = pageParams(query, { defaultLimit: 20, maxLimit: 50 });
  const q = visibleHosts(user.id)
    .join('host_favorites as f', 'f.host_id', 'u.id')
    .where('f.user_id', user.id)
    .select('u.*', 'f.created_at as fav_at');
  if (cursor) {
    if (!Number.isSafeInteger(cursor.at) || !Number.isSafeInteger(cursor.id)) throw validation('Invalid cursor');
    const at = new Date(cursor.at);
    q.where((w) => w.where('f.created_at', '<', at).orWhere((w2) => w2.where('f.created_at', at).andWhere('u.id', '<', cursor.id)));
  }
  const rows = await q.orderBy([{ column: 'f.created_at', order: 'desc' }, { column: 'u.id', order: 'desc' }]).limit(limit + 1);
  const page = finishPage(rows, limit, (u) => ({ at: new Date(u.fav_at).getTime(), id: u.id }));
  return { items: await hostItems(user.id, page.items), nextCursor: page.nextCursor };
}
