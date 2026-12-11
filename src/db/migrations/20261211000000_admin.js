// Admin panel: admin accounts, their login sessions and the audit log.
// Also indexes for the dashboard's date-range totals.

export async function up(knex) {
  const now = knex.fn.now(3);
  const dt = (t, name) => t.datetime(name, { precision: 3 }).nullable();

  await knex.schema.createTable('admins', (t) => {
    t.increments('id');
    t.string('email', 190).notNullable().unique();
    t.string('name', 80).notNullable();
    t.string('password_hash', 255).notNullable();
    t.enu('role', ['super_admin', 'finance', 'moderator', 'support']).notNullable();
    t.enu('status', ['active', 'disabled']).notNullable().defaultTo('active');
    // Wrong passwords in a row; 5 locks the account for 15 minutes.
    t.tinyint('failed_logins').unsigned().notNullable().defaultTo(0);
    dt(t, 'locked_until');
    dt(t, 'last_login_at');
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(now);
  });

  // The panel holds a random token; only its SHA-256 is stored.
  await knex.schema.createTable('admin_sessions', (t) => {
    t.increments('id');
    t.integer('admin_id').unsigned().notNullable().references('id').inTable('admins').onDelete('CASCADE');
    t.string('token_hash', 64).notNullable().unique();
    t.string('ip', 45).notNullable().defaultTo('');
    t.string('user_agent', 255).notNullable().defaultTo('');
    t.datetime('expires_at', { precision: 3 }).notNullable();
    t.datetime('last_used_at', { precision: 3 }).notNullable();
    dt(t, 'revoked_at');
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    t.index(['admin_id']);
  });

  // Every change an admin makes. admin_id is null for actions run from the server CLI.
  await knex.schema.createTable('audit_logs', (t) => {
    t.bigIncrements('id');
    t.integer('admin_id').unsigned().nullable().references('id').inTable('admins');
    t.string('action', 60).notNullable();
    t.string('target_type', 30).nullable();
    t.bigInteger('target_id').unsigned().nullable();
    t.text('details').nullable(); // JSON: { before, after, reason, ... }
    t.string('ip', 45).notNullable().defaultTo('');
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    t.index(['target_type', 'target_id', 'id']);
    t.index(['admin_id', 'id']);
    t.index(['action', 'id']);
  });

  await knex.schema.alterTable('users', (t) => t.index(['created_at']));
  await knex.schema.alterTable('payment_orders', (t) => t.index(['status', 'paid_at']));
  await knex.schema.alterTable('wallet_ledger', (t) => t.index(['created_at']));
  await knex.schema.alterTable('earnings_ledger', (t) => t.index(['created_at']));
  await knex.schema.alterTable('call_charges', (t) => t.index(['created_at']));
  await knex.schema.alterTable('reports', (t) => t.index(['target_type', 'target_id']));
}

export async function down(knex) {
  await knex.schema.alterTable('reports', (t) => t.dropIndex(['target_type', 'target_id']));
  await knex.schema.alterTable('call_charges', (t) => t.dropIndex(['created_at']));
  await knex.schema.alterTable('earnings_ledger', (t) => t.dropIndex(['created_at']));
  await knex.schema.alterTable('wallet_ledger', (t) => t.dropIndex(['created_at']));
  await knex.schema.alterTable('payment_orders', (t) => t.dropIndex(['status', 'paid_at']));
  await knex.schema.alterTable('users', (t) => t.dropIndex(['created_at']));
  await knex.schema.dropTableIfExists('audit_logs');
  await knex.schema.dropTableIfExists('admin_sessions');
  await knex.schema.dropTableIfExists('admins');
}
