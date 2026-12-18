// legal_pages: Terms, Privacy Policy, Community Guidelines, Host Agreement and Delete Account,
// written by admins and shown to the app as web pages (/pages/<slug>). version goes up when an
// admin asks everyone to accept again.
// users.terms_*: which Terms version the user accepted and when (sign-up, or again later).
// users.host_agreement_* / host_verifications.agreement_*: the Host Agreement accepted when
// applying (and again after a new version).
// support_tickets / support_messages: Help & Support chat between a user and the admins.
import { LEGAL_DEFAULTS, LEGAL_SLUGS } from '../legal-defaults.js';

export async function up(knex) {
  const now = knex.fn.now(3);

  await knex.schema.createTable('legal_pages', (t) => {
    t.string('slug', 40).primary();
    t.string('title', 120).notNullable();
    t.text('content', 'mediumtext').notNullable();
    t.integer('version').unsigned().notNullable().defaultTo(1);
    t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(now);
    t.integer('updated_by').unsigned().nullable().references('id').inTable('admins');
  });
  await knex('legal_pages').insert(LEGAL_SLUGS.map((slug) => ({ slug, ...LEGAL_DEFAULTS[slug], version: 1 })));

  await knex.schema.alterTable('users', (t) => {
    t.integer('terms_version').unsigned().nullable();
    t.datetime('terms_accepted_at', { precision: 3 }).nullable();
    t.integer('host_agreement_version').unsigned().nullable();
    t.datetime('host_agreement_accepted_at', { precision: 3 }).nullable();
  });
  await knex.schema.alterTable('host_verifications', (t) => {
    t.integer('agreement_version').unsigned().nullable();
    t.datetime('agreement_accepted_at', { precision: 3 }).nullable();
  });

  await knex.schema.createTable('support_tickets', (t) => {
    t.increments('id');
    t.integer('user_id').unsigned().notNullable().references('id').inTable('users');
    t.string('subject', 120).notNullable();
    t.string('category', 20).notNullable();
    t.enu('status', ['open', 'closed']).notNullable().defaultTo('open');
    t.enu('last_sender', ['user', 'admin']).notNullable().defaultTo('user');
    t.datetime('last_message_at', { precision: 3 }).notNullable().defaultTo(now);
    // The last message each side has read (unread counts).
    t.integer('user_read_message_id').unsigned().notNullable().defaultTo(0);
    t.integer('admin_read_message_id').unsigned().notNullable().defaultTo(0);
    t.enu('closed_by', ['user', 'admin']).nullable();
    t.integer('closed_by_admin_id').unsigned().nullable().references('id').inTable('admins');
    t.datetime('closed_at', { precision: 3 }).nullable();
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    t.index(['user_id', 'id']);
    t.index(['status', 'last_message_at']);
  });

  await knex.schema.createTable('support_messages', (t) => {
    t.increments('id');
    t.integer('ticket_id').unsigned().notNullable().references('id').inTable('support_tickets').onDelete('CASCADE');
    t.enu('sender', ['user', 'admin']).notNullable();
    t.integer('admin_id').unsigned().nullable().references('id').inTable('admins');
    t.string('text', 2000).notNullable();
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    t.index(['ticket_id', 'id']);
  });
}

export async function down(knex) {
  await knex.schema.dropTable('support_messages');
  await knex.schema.dropTable('support_tickets');
  await knex.schema.alterTable('host_verifications', (t) => {
    t.dropColumn('agreement_accepted_at');
    t.dropColumn('agreement_version');
  });
  await knex.schema.alterTable('users', (t) => {
    t.dropColumn('host_agreement_accepted_at');
    t.dropColumn('host_agreement_version');
    t.dropColumn('terms_accepted_at');
    t.dropColumn('terms_version');
  });
  await knex.schema.dropTable('legal_pages');
}
