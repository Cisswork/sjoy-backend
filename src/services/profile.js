import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { validation, notFound } from '../lib/errors.js';
import { z, parse } from '../lib/validate.js';
import { parseId } from '../lib/ids.js';
import { sniffType, storeFile } from '../lib/files.js';
import { account } from './serializers.js';
import { GENDERS } from './genders.js';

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
