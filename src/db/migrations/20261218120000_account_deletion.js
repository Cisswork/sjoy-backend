// Account deletion without the app, and the full erase 180 days after a deletion.
// otp_codes.purpose: 'login' or 'delete'. A code works only for its own purpose, so a deletion
//   code cannot log in and a login code cannot delete an account.
// users.erased_at: when the erase job removed what was kept for the 180 days (phone number,
//   chats, voice notes, KYC documents, payout details, support tickets, blocks).
// The Terms, Privacy Policy and Delete account pages get the new wording about both, but only
// while no admin has saved them yet (an admin's text is never overwritten).
import { LEGAL_DEFAULTS } from '../legal-defaults.js';

const REWORDED = ['terms', 'privacy', 'delete-account'];

export async function up(knex) {
  await knex.schema.alterTable('otp_codes', (t) => {
    t.enu('purpose', ['login', 'delete']).notNullable().defaultTo('login').after('phone');
  });
  await knex.schema.alterTable('users', (t) => {
    t.datetime('erased_at', { precision: 3 }).nullable();
    t.index(['status', 'erased_at', 'deleted_at']);
  });

  const pages = await knex('legal_pages').whereIn('slug', REWORDED).whereNull('updated_by').select('slug', 'content');
  for (const p of pages) {
    const { content } = LEGAL_DEFAULTS[p.slug];
    if (p.content !== content) await knex('legal_pages').where({ slug: p.slug }).whereNull('updated_by').update({ content, updated_at: knex.fn.now(3) });
  }
}

// The page texts are left as they are.
export async function down(knex) {
  await knex.schema.alterTable('users', (t) => {
    t.dropIndex(['status', 'erased_at', 'deleted_at']);
    t.dropColumn('erased_at');
  });
  await knex.schema.alterTable('otp_codes', (t) => {
    t.dropColumn('purpose');
  });
}
