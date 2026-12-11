// Admin accounts from the server shell (the first Super Admin, password resets, lock-outs).
//   npm run admin -- create --email you@example.com --name "Your Name" [--role super_admin]
//   npm run admin -- reset-password --email you@example.com
//   npm run admin -- disable --email you@example.com
//   npm run admin -- enable --email you@example.com
//   npm run admin -- list
// Roles: super_admin, finance, moderator, support. New and reset passwords are generated and
// printed once; change it in the panel under Account.
import { parseArgs } from 'node:util';
import { db } from '../src/db/knex.js';
import { z } from '../src/lib/validate.js';
import { toId, PREFIX } from '../src/lib/ids.js';
import { generatePassword, hashPassword } from '../src/lib/password.js';
import { ROLES, ROLE_LABELS } from '../src/services/admin/permissions.js';
import { audit } from '../src/services/admin/audit.js';
import { normalizeEmail } from '../src/services/admin/auth.js';

const USAGE = `Usage:
  npm run admin -- create --email <email> --name "<name>" [--role ${ROLES.join('|')}]
  npm run admin -- reset-password --email <email>
  npm run admin -- disable --email <email>
  npm run admin -- enable --email <email>
  npm run admin -- list`;

const CLI = { admin: null, ip: 'cli' };

class UsageError extends Error {}

function readArgs() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: { email: { type: 'string' }, name: { type: 'string' }, role: { type: 'string', default: 'super_admin' } },
    });
  } catch (err) {
    throw new UsageError(err.message);
  }
}

function emailArg(values) {
  const email = normalizeEmail(values.email);
  if (!z.email().max(190).safeParse(email).success) throw new UsageError('Give a valid --email');
  return email;
}

async function findAdmin(email) {
  const a = await db('admins').where({ email }).first();
  if (!a) throw new UsageError(`No admin with email ${email}`);
  return a;
}

const revokeSessions = (trx, adminId, now) =>
  trx('admin_sessions').where({ admin_id: adminId }).whereNull('revoked_at').update({ revoked_at: now });

async function create(values) {
  const email = emailArg(values);
  const name = String(values.name ?? '').trim();
  if (!name || name.length > 80) throw new UsageError('Give --name (1-80 characters)');
  if (!ROLES.includes(values.role)) throw new UsageError(`--role must be one of ${ROLES.join(', ')}`);
  if (await db('admins').where({ email }).first('id')) throw new UsageError(`An admin with email ${email} already exists`);

  const password = generatePassword();
  const now = new Date();
  const id = await db.transaction(async (trx) => {
    const [newId] = await trx('admins').insert({
      email,
      name,
      role: values.role,
      password_hash: await hashPassword(password),
      status: 'active',
      created_at: now,
      updated_at: now,
    });
    await audit(trx, CLI, 'admin.create', { targetType: 'admin', targetId: newId, details: { email, name, role: values.role } });
    return newId;
  });
  console.log(`Admin created: ${toId(PREFIX.admin, id)} ${email} (${ROLE_LABELS[values.role]})`);
  console.log(`Password: ${password}`);
  console.log('Log in to the admin panel and change it under Account.');
}

async function resetPassword(values) {
  const a = await findAdmin(emailArg(values));
  const password = generatePassword();
  const now = new Date();
  await db.transaction(async (trx) => {
    await trx('admins')
      .where({ id: a.id })
      .update({ password_hash: await hashPassword(password), failed_logins: 0, locked_until: null, updated_at: now });
    await revokeSessions(trx, a.id, now);
    await audit(trx, CLI, 'admin.password_reset', { targetType: 'admin', targetId: a.id });
  });
  console.log(`New password for ${a.email}: ${password}`);
  console.log('All their sessions were logged out.');
}

async function setStatus(values, status) {
  const a = await findAdmin(emailArg(values));
  if (a.status === status) {
    console.log(`${a.email} is already ${status}`);
    return;
  }
  const now = new Date();
  await db.transaction(async (trx) => {
    await trx('admins').where({ id: a.id }).update({ status, updated_at: now });
    if (status === 'disabled') await revokeSessions(trx, a.id, now);
    await audit(trx, CLI, 'admin.status', {
      targetType: 'admin',
      targetId: a.id,
      details: { before: { status: a.status }, after: { status } },
    });
  });
  console.log(`${a.email} is now ${status}`);
}

async function list() {
  const rows = await db('admins').orderBy('id');
  if (!rows.length) {
    console.log('No admins yet. Create one with: npm run admin -- create --email <email> --name "<name>"');
    return;
  }
  console.table(
    rows.map((a) => ({
      id: toId(PREFIX.admin, a.id),
      email: a.email,
      name: a.name,
      role: a.role,
      status: a.status,
      lastLogin: a.last_login_at ? new Date(a.last_login_at).toISOString() : '',
    })),
  );
}

try {
  const { positionals, values } = readArgs();
  const commands = {
    create: () => create(values),
    'reset-password': () => resetPassword(values),
    disable: () => setStatus(values, 'disabled'),
    enable: () => setStatus(values, 'active'),
    list,
  };
  const run = commands[positionals[0]];
  if (!run) throw new UsageError(positionals[0] ? `Unknown command ${positionals[0]}` : 'Give a command');
  await run();
} catch (err) {
  if (err instanceof UsageError) {
    console.error(`${err.message}\n\n${USAGE}`);
  } else if (err.code === 'ER_NO_SUCH_TABLE') {
    console.error('The admin tables are missing. Run: npm run db:migrate');
  } else {
    console.error(err);
  }
  process.exitCode = 1;
} finally {
  await db.destroy();
}
