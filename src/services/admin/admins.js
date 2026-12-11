// Admin accounts from the panel (Super Admin only). The CLI (scripts/admin.js) does the same from
// the server shell. New and reset passwords are generated and returned once.
import { db } from '../../db/knex.js';
import { invalidState, notFound, validation } from '../../lib/errors.js';
import { z, parse } from '../../lib/validate.js';
import { parseId, PREFIX } from '../../lib/ids.js';
import { withTx } from '../../lib/tx.js';
import { generatePassword, hashPassword } from '../../lib/password.js';
import { iso } from '../serializers.js';
import { ROLES } from './permissions.js';
import { normalizeEmail, serializeAdmin } from './auth.js';
import { audit } from './audit.js';

function adminIdParam(value) {
  const id = parseId(PREFIX.admin, value);
  if (!id) throw notFound('Admin not found');
  return id;
}

const serialize = (a, now = new Date()) => ({
  ...serializeAdmin(a),
  // Locked after 5 wrong passwords; a password reset unlocks.
  lockedUntil: a.locked_until && new Date(a.locked_until) > now ? iso(a.locked_until) : null,
});

const revokeSessions = (trx, adminId, now) =>
  trx('admin_sessions').where({ admin_id: adminId }).whereNull('revoked_at').update({ revoked_at: now });

// The row, locked for this transaction.
async function lockAdmin(trx, id) {
  const a = await trx('admins').where({ id }).forUpdate().first();
  if (!a) throw notFound('Admin not found');
  return a;
}

// Taking away Super Admin (new role or disabled) must leave at least one active Super Admin.
async function keepOneSuperAdmin(trx, a) {
  if (a.role !== 'super_admin' || a.status !== 'active') return;
  const others = await trx('admins')
    .where({ role: 'super_admin', status: 'active' })
    .whereNot({ id: a.id })
    .forUpdate()
    .select('id');
  if (!others.length) throw invalidState('Keep at least one active Super Admin');
}

// GET /admin/admins
export async function listAdmins() {
  const rows = await db('admins').orderBy('id');
  const now = new Date();
  return { items: rows.map((a) => serialize(a, now)) };
}

const nameSchema = z.string({ message: 'name is required' }).trim().min(1, 'name is required').max(80, 'name can be at most 80 characters');
const roleSchema = z.enum(ROLES, `role must be one of ${ROLES.join(', ')}`);

const createSchema = z.object({
  email: z.preprocess(
    (v) => (typeof v === 'string' ? normalizeEmail(v) : v),
    z.email({ message: 'Enter a valid email' }).max(190, 'email is too long'),
  ),
  name: nameSchema,
  role: roleSchema,
});

// POST /admin/admins
export async function createAdmin(ctx, body) {
  const { email, name, role } = parse(createSchema, body);
  const password = generatePassword();
  const passwordHash = await hashPassword(password);
  const id = await withTx(async (trx) => {
    if (await trx('admins').where({ email }).first('id')) throw invalidState('An admin with this email already exists');
    const now = new Date();
    const [newId] = await trx('admins').insert({
      email,
      name,
      role,
      password_hash: passwordHash,
      status: 'active',
      created_at: now,
      updated_at: now,
    });
    await audit(trx, ctx, 'admin.create', { targetType: 'admin', targetId: newId, details: { email, name, role } });
    return newId;
  });
  return { admin: serialize(await db('admins').where({ id }).first()), password };
}

const updateSchema = z.object({ name: nameSchema, role: roleSchema }).partial().strict();

// PATCH /admin/admins/:id. Name and role. A new role applies from their next request.
export async function updateAdmin(ctx, idValue, body) {
  const id = adminIdParam(idValue);
  const patch = parse(updateSchema, body);
  if (!Object.keys(patch).length) throw validation('Send name or role');
  await withTx(async (trx) => {
    const a = await lockAdmin(trx, id);
    const before = {};
    const after = {};
    for (const k of ['name', 'role']) {
      if (patch[k] !== undefined && patch[k] !== a[k]) {
        before[k] = a[k];
        after[k] = patch[k];
      }
    }
    if (!Object.keys(after).length) throw validation('Nothing changed');
    if (after.role) {
      if (id === ctx.admin.id) throw validation('You cannot change your own role');
      if (after.role !== 'super_admin') await keepOneSuperAdmin(trx, a);
    }
    await trx('admins').where({ id }).update({ ...after, updated_at: new Date() });
    await audit(trx, ctx, 'admin.update', { targetType: 'admin', targetId: id, details: { before, after } });
  });
  return { admin: serialize(await db('admins').where({ id }).first()) };
}

const statusSchema = z.object({ status: z.enum(['active', 'disabled'], 'status must be active or disabled') });

// POST /admin/admins/:id/status. Disabling logs them out everywhere.
export async function setAdminStatus(ctx, idValue, body) {
  const id = adminIdParam(idValue);
  const { status } = parse(statusSchema, body);
  if (id === ctx.admin.id) throw validation('You cannot disable or enable yourself');
  await withTx(async (trx) => {
    const a = await lockAdmin(trx, id);
    if (a.status === status) throw invalidState(`This admin is already ${status}`);
    if (status === 'disabled') await keepOneSuperAdmin(trx, a);
    const now = new Date();
    await trx('admins').where({ id }).update({ status, updated_at: now });
    if (status === 'disabled') await revokeSessions(trx, id, now);
    await audit(trx, ctx, 'admin.status', {
      targetType: 'admin',
      targetId: id,
      details: { before: { status: a.status }, after: { status } },
    });
  });
  return { admin: serialize(await db('admins').where({ id }).first()) };
}

// POST /admin/admins/:id/reset-password. New password, unlocked, logged out everywhere.
// For your own password use POST /admin/auth/password.
export async function resetAdminPassword(ctx, idValue) {
  const id = adminIdParam(idValue);
  if (id === ctx.admin.id) throw validation('Change your own password under My account');
  const password = generatePassword();
  const passwordHash = await hashPassword(password);
  await withTx(async (trx) => {
    await lockAdmin(trx, id);
    const now = new Date();
    await trx('admins').where({ id }).update({ password_hash: passwordHash, failed_logins: 0, locked_until: null, updated_at: now });
    await revokeSessions(trx, id, now);
    await audit(trx, ctx, 'admin.password_reset', { targetType: 'admin', targetId: id });
  });
  return { admin: serialize(await db('admins').where({ id }).first()), password };
}
