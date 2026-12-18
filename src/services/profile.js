import fs from 'node:fs/promises';
import path from 'node:path';
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { validation, notFound, payoutPending, accountDeleted } from '../lib/errors.js';
import { z, parse } from '../lib/validate.js';
import { parseId } from '../lib/ids.js';
import { withTx } from '../lib/tx.js';
import { sniffType, storeFile } from '../lib/files.js';
import { account, peer, iso } from './serializers.js';
import { pageParams, finishPage } from '../lib/pagination.js';
import { GENDERS } from './genders.js';
import { lockUser } from './wallet.js';
import { recomputeAvailability } from './availability.js';
import { endUserActivity } from './presence.js';
import { disconnectUser } from './realtime.js';
import { phoneFingerprint } from '../lib/secretBox.js';
import { termsVersion } from './legal.js';

async function freshAccount(userId) {
  return account(await db('users').where({ id: userId }).first());
}

const profileSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, 'Display name cannot be blank')
    .max(32, 'Display name can be at most 32 characters')
    .optional(),
  bio: z.string().max(160, 'Bio can be at most 160 characters').optional(),
  // null clears it.
  gender: z.enum(GENDERS, `gender must be ${GENDERS.join(', ')} or null`).nullable().optional(),
});

export async function updateProfile(user, body) {
  const { displayName, bio, gender } = parse(profileSchema, body);
  const patch = {};
  if (displayName !== undefined) patch.display_name = displayName;
  if (bio !== undefined) patch.bio = bio.trim();
  if (gender !== undefined) patch.gender = gender;
  if (Object.keys(patch).length) {
    await db('users').where({ id: user.id }).update({ ...patch, updated_at: new Date() });
  }
  return freshAccount(user.id);
}

export async function setAvatar(user, file) {
  if (!file) throw validation('file is required');
  const kind = sniffType(file.buffer);
  if (kind !== 'jpeg' && kind !== 'png') throw validation('Profile photo must be a JPEG or PNG image');
  const stored = await storeFile(env.uploadsDir, 'avatars', kind === 'jpeg' ? 'jpg' : 'png', file.buffer);
  await db('users').where({ id: user.id }).update({ avatar_url: stored, updated_at: new Date() });
  return freshAccount(user.id);
}

export async function confirmAge(user, body) {
  const { confirmed } = parse(z.object({ confirmed: z.literal(true, 'confirmed must be true') }), body);
  if (confirmed !== true) throw validation('confirmed must be true');
  // Asking again keeps the first time.
  if (!user.age_confirmed || !user.age_confirmed_at) {
    const now = new Date();
    await db('users')
      .where({ id: user.id })
      .update({ age_confirmed: true, age_confirmed_at: user.age_confirmed_at ?? now, updated_at: now });
  }
  return freshAccount(user.id);
}

// POST /me/terms-acceptance: accepts the current Terms & Conditions (with the Privacy Policy).
// For accounts made before sign-up asked for it, and after an admin publishes a new version.
// Accepting the version you already accepted keeps the first time.
export async function acceptTerms(user, body) {
  parse(z.object({ accepted: z.literal(true, 'accepted must be true') }), body);
  if ((user.terms_version ?? 0) < termsVersion()) {
    const now = new Date();
    await db('users').where({ id: user.id }).update({ terms_version: termsVersion(), terms_accepted_at: now, updated_at: now });
  }
  return freshAccount(user.id);
}

const deviceSchema = z.object({
  token: z.string().trim().min(1, 'token is required').max(512, 'token is too long'),
  platform: z.enum(['android', 'ios'], 'platform must be android or ios'),
});

export async function setDevice(user, sessionId, body) {
  const { token, platform } = parse(deviceSchema, body);
  const now = new Date();
  // A token belongs to one device; if another account used it before, it moves here.
  await db('devices')
    .insert({ user_id: user.id, session_id: sessionId, token, platform, updated_at: now })
    .onConflict('token')
    .merge({ user_id: user.id, session_id: sessionId, platform, updated_at: now });
  // One token per login: when Firebase gives this device a new token, the old one goes.
  await db('devices').where({ session_id: sessionId }).whereNot({ token }).del();
  return { ok: true };
}

// Stops push to this login's device (e.g. notifications turned off in the app). Logout does it too.
export async function removeDevice(user, sessionId) {
  await db('devices').where({ user_id: user.id, session_id: sessionId }).del();
  return { ok: true };
}

async function targetUser(idParam) {
  const id = parseId('usr', idParam);
  if (!id) throw notFound('User not found');
  const u = await db('users').where({ id }).first('id');
  if (!u) throw notFound('User not found');
  return id;
}

export async function blockUser(user, idParam) {
  const id = await targetUser(idParam);
  if (id === user.id) throw validation('You cannot block yourself');
  await db('blocks').insert({ blocker_id: user.id, blocked_id: id, created_at: new Date() }).onConflict().ignore();
  return { ok: true };
}

export async function unblockUser(user, idParam) {
  const id = await targetUser(idParam);
  if (id === user.id) throw validation('You cannot block yourself');
  await db('blocks').where({ blocker_id: user.id, blocked_id: id }).del();
  return { ok: true };
}

// GET /users/blocked?cursor=&limit= . The people this account blocked (not who blocked it),
// newest block first.
export async function listBlocked(user, query) {
  const { limit, cursor } = pageParams(query, { defaultLimit: 50, maxLimit: 100 });
  const q = db('blocks as b')
    .join('users as u', 'u.id', 'b.blocked_id')
    .where('b.blocker_id', user.id)
    .select('u.*', 'b.created_at as blocked_at')
    .orderBy('b.created_at', 'desc')
    .orderBy('b.blocked_id', 'desc')
    .limit(limit + 1);
  if (cursor) {
    const t = Number(cursor.t);
    const id = Number(cursor.id);
    if (!Number.isSafeInteger(t) || !Number.isSafeInteger(id) || id < 1) throw validation('Invalid cursor');
    const at = new Date(t);
    q.where((w) => w.where('b.created_at', '<', at).orWhere((x) => x.where('b.created_at', at).andWhere('b.blocked_id', '<', id)));
  }
  const page = finishPage(await q, limit, (u) => ({ t: new Date(u.blocked_at).getTime(), id: u.id }));
  return {
    items: page.items.map((u) => ({ ...peer(u), blockedAt: iso(u.blocked_at) })),
    nextCursor: page.nextCursor,
  };
}

// ---------- Settings ----------

const settingsView = (u) => ({ pushEnabled: !!u.push_enabled, messagePreview: !!u.message_preview });

const SETTING_COLUMNS = { pushEnabled: 'push_enabled', messagePreview: 'message_preview' };

const settingsSchema = z.strictObject(
  {
    pushEnabled: z.boolean('pushEnabled must be true or false').optional(),
    messagePreview: z.boolean('messagePreview must be true or false').optional(),
  },
  { error: (iss) => (iss.code === 'unrecognized_keys' ? `Unknown setting: ${iss.keys.join(', ')}` : undefined) },
);

// GET /me/settings
export async function getUserSettings(user) {
  return settingsView(await db('users').where({ id: user.id }).first('push_enabled', 'message_preview'));
}

// PATCH /me/settings: any of the keys; returns all of them.
export async function updateUserSettings(user, body) {
  const input = parse(settingsSchema, body);
  const keys = Object.keys(input);
  if (!keys.length) throw validation('Send at least one setting');
  const patch = Object.fromEntries(keys.map((k) => [SETTING_COLUMNS[k], input[k]]));
  await db('users').where({ id: user.id }).update({ ...patch, updated_at: new Date() });
  return getUserSettings(user);
}

// ---------- Account deletion ----------

// DELETE /me. The account stops working at once and its profile is cleared. Kept, because the
// law and the books need them: coin and earnings ledgers, payments, payouts, calls, reports,
// host application records, and the phone number (deleted_phone) for the retention period.
// Coins and unpaid earnings are lost.
// An active account frees its number, so the same number can sign up again as a new account.
// A suspended or blocked account keeps its number taken, so deleting cannot undo a ban.
export async function deleteAccount(user) {
  const before = await withTx(async (trx) => {
    const u = await lockUser(trx, user.id);
    if (!u || u.status === 'deleted') throw accountDeleted();
    if (await trx('payout_requests').where({ host_id: u.id, status: 'pending' }).first('id')) throw payoutPending();

    const now = new Date();
    await trx('users')
      .where({ id: u.id })
      .update({
        status: 'deleted',
        deleted_at: now,
        deleted_phone: u.phone,
        ...(u.status === 'active' ? { phone: `x${u.id}` } : {}),
        display_name: 'Deleted user',
        bio: '',
        avatar_url: '',
        gender: null,
        vip_expires_at: null,
        host_online_pref: false,
        updated_at: now,
      });
    await trx('sessions').where({ user_id: u.id }).whereNull('revoked_at').update({ revoked_at: now });
    await trx('devices').where({ user_id: u.id }).del();
    await trx('host_favorites').where({ user_id: u.id }).orWhere({ host_id: u.id }).del();
    await trx('notifications').where({ user_id: u.id }).del();
    // A host application still waiting is closed, so it leaves the admin review queue.
    if (u.host_verification === 'pending') {
      await trx('host_verifications')
        .where({ user_id: u.id, status: 'pending' })
        .update({ status: 'rejected', reject_reason: 'Account deleted by the user', reviewed_at: now });
      await trx('users').where({ id: u.id }).update({ host_verification: 'rejected' });
    }
    return u;
  });

  // Calls, the room seat or live room, and a match search end like a hang-up; then the sockets go.
  await endUserActivity(user.id, { deleted: true });
  await withTx((trx) => recomputeAvailability(trx, user.id));
  disconnectUser(user.id);
  if (before.avatar_url) {
    await fs.unlink(path.join(env.uploadsDir, before.avatar_url)).catch(() => {});
  }
  return { ok: true };
}

// The IT Rules 2021 ask for registration details to be kept 180 days after an account is closed.
export const DELETED_PHONE_KEEP_DAYS = 180;
const PURGE_BATCH = 500;

// Removes the phone number of accounts deleted more than DELETED_PHONE_KEEP_DAYS ago. A number
// that stayed taken (suspended or blocked account) is swapped for its fingerprint, so it still
// cannot sign up again. Safe to run again: done accounts no longer match. Returns how many.
export async function purgeDeletedPhones(now = new Date()) {
  const cutoff = new Date(now.getTime() - DELETED_PHONE_KEEP_DAYS * 86_400_000);
  let purged = 0;
  for (;;) {
    const rows = await db('users')
      .where({ status: 'deleted' })
      .where('deleted_at', '<=', cutoff)
      .where((w) => w.whereNotNull('deleted_phone').orWhere('phone', 'not like', 'x%'))
      .orderBy('id')
      .limit(PURGE_BATCH)
      .select('id', 'dial_code', 'phone');
    for (const u of rows) {
      const reserved = !u.phone.startsWith('x');
      await db('users')
        .where({ id: u.id, status: 'deleted' })
        .update({
          deleted_phone: null,
          ...(reserved ? { phone: `x${u.id}`, reserved_phone_hash: phoneFingerprint(u.dial_code, u.phone) } : {}),
          // The real time, also when a test runs it as of a later date.
          updated_at: new Date(),
        });
    }
    purged += rows.length;
    if (rows.length < PURGE_BATCH) return purged;
  }
}
