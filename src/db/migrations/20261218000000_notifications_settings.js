// notifications: the in-app notification list (GET /notifications). Old rows are deleted after 90 days.
// users.push_enabled / users.message_preview: the account's push settings (GET/PATCH /me/settings).
// reports: a "problem with the app" report from Settings has target_type 'app' and context_type
// 'settings', with no target or context id.

export async function up(knex) {
  await knex.schema.createTable('notifications', (t) => {
    t.increments('id');
    t.integer('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.string('type', 40).notNullable();
    t.string('title', 150).notNullable();
    t.string('body', 500).notNullable().defaultTo('');
    t.text('data').nullable(); // JSON: ids the app needs to open the right screen
    t.datetime('read_at', { precision: 3 }).nullable();
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.index(['user_id', 'id']);
    t.index(['user_id', 'read_at']);
    t.index(['created_at']);
  });

  await knex.schema.alterTable('users', (t) => {
    t.boolean('push_enabled').notNullable().defaultTo(true);
    t.boolean('message_preview').notNullable().defaultTo(true);
  });

  await knex.raw("ALTER TABLE reports MODIFY target_type ENUM('user','call','room','app') NOT NULL");
  await knex.raw('ALTER TABLE reports MODIFY target_id INT UNSIGNED NULL');
  await knex.raw("ALTER TABLE reports MODIFY context_type ENUM('chat','call','room','settings') NOT NULL");
  await knex.raw('ALTER TABLE reports MODIFY context_id INT UNSIGNED NULL');
}

export async function down(knex) {
  await knex('reports').where({ target_type: 'app' }).orWhere({ context_type: 'settings' }).del();
  await knex.raw('ALTER TABLE reports MODIFY context_id INT UNSIGNED NOT NULL');
  await knex.raw("ALTER TABLE reports MODIFY context_type ENUM('chat','call','room') NOT NULL");
  await knex.raw('ALTER TABLE reports MODIFY target_id INT UNSIGNED NOT NULL');
  await knex.raw("ALTER TABLE reports MODIFY target_type ENUM('user','call','room') NOT NULL");

  await knex.schema.alterTable('users', (t) => {
    t.dropColumn('message_preview');
    t.dropColumn('push_enabled');
  });
  await knex.schema.dropTable('notifications');
}
