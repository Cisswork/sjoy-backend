// 180 days after an account is deleted its phone number is removed (now eraseDeletedAccounts).
// A suspended or blocked account that was deleted must keep its number from signing up again, so
// instead of the number it keeps reserved_phone_hash: a keyed fingerprint (HMAC) of it.

export async function up(knex) {
  await knex.schema.alterTable('users', (t) => {
    t.string('reserved_phone_hash', 64).nullable();
    t.index(['reserved_phone_hash']);
  });
}

export async function down(knex) {
  await knex.schema.alterTable('users', (t) => {
    t.dropIndex(['reserved_phone_hash']);
    t.dropColumn('reserved_phone_hash');
  });
}
