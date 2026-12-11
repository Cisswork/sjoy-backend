import crypto from 'node:crypto';
import { db } from '../../db/knex.js';
import { forbidden, invalidCredentials, tooManyRequests, unauthorized, validation } from '../../lib/errors.js';
import { z, parse } from '../../lib/validate.js';
import { toId, PREFIX } from '../../lib/ids.js';
import { addSeconds } from '../../lib/time.js';
import { PASSWORD_MAX, PASSWORD_MIN, burnPasswordCheck, hashPassword, verifyPassword } from '../../lib/password.js';
import { iso } from '../serializers.js';
import { permissionsOf, ROLE_LABELS } from './permissions.js';
import { audit } from './audit.js';

// A session ends 12 hours after login, or after 2 hours without a request.
export const SESSION_HOURS = 12;
export const IDLE_MINUTES = 120;
const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;
const TOKEN_PREFIX = 'sjadm_';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function serializeAdmin(a) {
  return {
    id: toId(PREFIX.admin, a.id),
    email: a.email,
    name: a.name,
    role: a.role,
    roleLabel: ROLE_LABELS[a.role] ?? a.role,
    status: a.status,
    lastLoginAt: iso(a.last_login_at),
    createdAt: iso(a.created_at),
  };
}

export const normalizeEmail = (s) => String(s ?? '').trim().toLowerCase();

const loginSchema = z.object({
  email: z.string({ message: 'email is required' }).trim().min(1, 'email is required').max(190, 'email is too long'),
  password: z.string({ message: 'password is required' }).min(1, 'password is required').max(PASSWORD_MAX, 'password is too long'),
});

function lockedError(until, now) {
  const minutes = Math.max(1, Math.ceil((new Date(until) - now) / 60000));
  return tooManyRequests(`Too many wrong passwords. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`);
}

// POST /admin/auth/login
export async function login(body, { ip = '', userAgent = '' } = {}) {
  const { email: rawEmail, password } = parse(loginSchema, body);
  const email = normalizeEmail(rawEmail);
  const now = new Date();

  const admin = await db('admins').where({ email }).first();
  if (!admin) {
    await burnPasswordCheck(password);
    throw invalidCredentials();
  }
  if (admin.locked_until && new Date(admin.locked_until) > now) throw lockedError(admin.locked_until, now);
  if (admin.locked_until) {
    // The lock ran out: start counting again.
    await db('admins').where({ id: admin.id, locked_until: admin.locked_until }).update({ failed_logins: 0, locked_until: null });
  }

  // Take one attempt before checking, so parallel guesses cannot go past the limit.
  const claimed = await db('admins').where({ id: admin.id }).andWhere('failed_logins', '<', LOCK_AFTER).increment('failed_logins', 1);
  if (!claimed) throw lockedError(addSeconds(now, LOCK_MINUTES * 60), now);

  if (!(await verifyPassword(password, admin.password_hash))) {
    const row = await db('admins').where({ id: admin.id }).first('failed_logins');
    if (row.failed_logins >= LOCK_AFTER) {
      await db('admins')
        .where({ id: admin.id })
        .whereNull('locked_until')
        .update({ locked_until: addSeconds(now, LOCK_MINUTES * 60), updated_at: now });
    }
    throw invalidCredentials();
  }

  await db('admins').where({ id: admin.id }).update({ failed_logins: 0, locked_until: null });
  if (admin.status !== 'active') throw forbidden('This admin account is disabled');

  const token = TOKEN_PREFIX + crypto.randomBytes(32).toString('base64url');
  const expiresAt = addSeconds(now, SESSION_HOURS * 3600);
  await db('admin_sessions').insert({
    admin_id: admin.id,
    token_hash: sha256(token),
    ip: String(ip).slice(0, 45),
    user_agent: String(userAgent).slice(0, 255),
    expires_at: expiresAt,
    last_used_at: now,
    created_at: now,
  });
  await db('admins').where({ id: admin.id }).update({ last_login_at: now, updated_at: now });
  await audit(db, { admin, ip }, 'auth.login', { targetType: 'admin', targetId: admin.id });

  return {
    token,
    expiresAt: iso(expiresAt),
    admin: serializeAdmin({ ...admin, last_login_at: now }),
    permissions: permissionsOf(admin.role),
  };
}

// Used by the requireAdmin middleware on every admin request.
export async function authenticate(token) {
  if (typeof token !== 'string' || !token.startsWith(TOKEN_PREFIX)) throw unauthorized();
  const row = await db('admin_sessions as s')
    .join('admins as a', 'a.id', 's.admin_id')
    .where('s.token_hash', sha256(token))
    .first(
      's.id as session_id',
      's.expires_at',
      's.last_used_at',
      's.revoked_at',
      'a.id',
      'a.email',
      'a.name',
      'a.role',
      'a.status',
      'a.last_login_at',
      'a.created_at',
    );
  const now = new Date();
  const idleLimit = addSeconds(now, -IDLE_MINUTES * 60);
  if (!row || row.revoked_at || new Date(row.expires_at) <= now || new Date(row.last_used_at) <= idleLimit) {
    throw unauthorized('Your session has ended. Please log in again');
  }
  if (row.status !== 'active') throw unauthorized('This admin account is disabled');

  // Keep the session alive; at most one write a minute.
  if (now - new Date(row.last_used_at) > 60_000) {
    await db('admin_sessions').where({ id: row.session_id }).update({ last_used_at: now });
  }
  const { session_id: sessionId, expires_at: expiresAt, ...admin } = row;
  delete admin.last_used_at;
  delete admin.revoked_at;
  return { admin, sessionId, expiresAt };
}

// GET /admin/auth/me
export function me(req) {
  return {
    admin: serializeAdmin(req.admin),
    permissions: permissionsOf(req.admin.role),
    session: { expiresAt: iso(req.adminSessionExpiresAt), idleMinutes: IDLE_MINUTES },
  };
}

// POST /admin/auth/logout
export async function logout(ctx, sessionId) {
  await db('admin_sessions').where({ id: sessionId }).whereNull('revoked_at').update({ revoked_at: new Date() });
  await audit(db, ctx, 'auth.logout', { targetType: 'admin', targetId: ctx.admin.id });
  return { ok: true };
}

export const newPasswordSchema = z
  .string({ message: 'newPassword is required' })
  .min(PASSWORD_MIN, `Password must be at least ${PASSWORD_MIN} characters`)
  .max(PASSWORD_MAX, `Password can be at most ${PASSWORD_MAX} characters`);

const changePasswordSchema = z.object({
  currentPassword: z.string({ message: 'currentPassword is required' }).min(1, 'currentPassword is required').max(PASSWORD_MAX),
  newPassword: newPasswordSchema,
});

// POST /admin/auth/password. Logs out every other session of this admin.
export async function changePassword(ctx, sessionId, body) {
  const { currentPassword, newPassword } = parse(changePasswordSchema, body);
  if (newPassword === currentPassword) throw validation('The new password must be different');
  if (normalizeEmail(newPassword) === ctx.admin.email) throw validation('Do not use your email as the password');
  const row = await db('admins').where({ id: ctx.admin.id }).first('password_hash');
  if (!(await verifyPassword(currentPassword, row.password_hash))) {
    throw validation('Current password is wrong');
  }
  const hash = await hashPassword(newPassword);
  const now = new Date();
  await db.transaction(async (trx) => {
    await trx('admins').where({ id: ctx.admin.id }).update({ password_hash: hash, updated_at: now });
    await trx('admin_sessions')
      .where({ admin_id: ctx.admin.id })
      .whereNot({ id: sessionId })
      .whereNull('revoked_at')
      .update({ revoked_at: now });
    await audit(trx, ctx, 'auth.password_change', { targetType: 'admin', targetId: ctx.admin.id });
  });
  return { ok: true };
}

// Hourly: drop sessions a week after they ended.
export async function adminCleanupTick() {
  const weekAgo = addSeconds(new Date(), -7 * 86400);
  await db('admin_sessions')
    .where((w) => w.where('expires_at', '<', weekAgo).orWhere('revoked_at', '<', weekAgo))
    .del();
}
