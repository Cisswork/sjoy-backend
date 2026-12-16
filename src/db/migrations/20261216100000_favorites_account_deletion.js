// host_favorites: hosts a user saved with the heart button.
// users.status 'deleted': the owner deleted the account (DELETE /me). The profile is cleared;
// money, call and report records stay. deleted_phone keeps the number for the legal retention
// period, because the phone column is freed so the number can sign up again.

export async function up(knex) {
  await knex.schema.createTable('host_favorites', (t) => {
    t.integer('user_id').unsigned().notNullable().references('id').inTable('users');
    t.integer('host_id').unsigned().notNullable().references('id').inTable('users');
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.primary(['user_id', 'host_id']);
    t.index(['user_id', 'created_at']);
    t.index(['host_id']);
  });

  await knex.schema.alterTable('users', (t) => {
    t.enu('status', ['active', 'suspended', 'blocked', 'deleted']).notNullable().defaultTo('active').alter();
    t.datetime('deleted_at', { precision: 3 }).nullable();
    t.string('deleted_phone', 20).nullable();
  });
}

export async function down(knex) {
  // A deleted account cannot be turned back into one of the old statuses without losing that it
  // was deleted, so refuse instead of guessing.
  const deleted = await knex('users').where({ status: 'deleted' }).count({ n: '*' }).first();
  if (Number(deleted?.n) > 0) {
    throw new Error('Cannot roll back: some accounts are deleted (status = deleted). Keep this migration.');
  }
  await knex.schema.alterTable('users', (t) => {
    t.dropColumn('deleted_phone');
    t.dropColumn('deleted_at');
    t.enu('status', ['active', 'suspended', 'blocked']).notNullable().defaultTo('active').alter();
  });
  await knex.schema.dropTable('host_favorites');
}
