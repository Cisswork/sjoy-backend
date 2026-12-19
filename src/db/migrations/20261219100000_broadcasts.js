// broadcasts: notifications an admin sends from the panel (Notifications page) with a subject and a
// message, to chosen accounts or to a group (all hosts, all users, everyone). Each account gets a
// row in notifications (type 'announcement', broadcast_id set) and a push.
// A group is sent in batches in the background; last_user_id is how far it got, so a restart
// carries on where it stopped. up_to_user_id keeps accounts made after the send out of it.

export async function up(knex) {
  await knex.schema.createTable('broadcasts', (t) => {
    t.increments('id');
    t.integer('admin_id').unsigned().notNullable().references('id').inTable('admins');
    t.enu('audience', ['chosen', 'hosts', 'users', 'everyone']).notNullable();
    // JSON array of user ids, for audience 'chosen' (at most 100).
    t.text('user_ids').nullable();
    t.string('title', 100).notNullable();
    t.string('body', 500).notNullable();
    t.enu('status', ['sending', 'sent']).notNullable().defaultTo('sending');
    t.integer('up_to_user_id').unsigned().notNullable().defaultTo(0);
    t.integer('last_user_id').unsigned().notNullable().defaultTo(0);
    t.integer('recipients').unsigned().notNullable().defaultTo(0);
    t.integer('done_count').unsigned().notNullable().defaultTo(0);
    t.integer('pushed_count').unsigned().notNullable().defaultTo(0);
    t.integer('push_off_count').unsigned().notNullable().defaultTo(0);
    t.integer('no_phone_count').unsigned().notNullable().defaultTo(0);
    t.integer('push_failed_count').unsigned().notNullable().defaultTo(0);
    t.datetime('created_at', { precision: 3 }).notNullable();
    t.datetime('finished_at', { precision: 3 }).nullable();
    t.index(['status']);
  });

  await knex.schema.alterTable('notifications', (t) => {
    t.integer('broadcast_id').unsigned().nullable().references('id').inTable('broadcasts').onDelete('SET NULL');
  });
}

export async function down(knex) {
  await knex.schema.alterTable('notifications', (t) => {
    t.dropForeign(['broadcast_id']);
    t.dropColumn('broadcast_id');
  });
  await knex.schema.dropTable('broadcasts');
}
