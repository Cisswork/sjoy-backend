// WeJoy-style update (CHANGES-wejoy.md):
// - users: when a host was approved (the New tab), call rating totals, popularity score, level,
//   languages, admin boost and frame.
// - host_media: a host's gallery photos and cover video, approved by an admin before anyone sees them.
// - call_ratings: one rating per call, by the caller.
// - rooms.notice, room_seats (stage seats), room_seat_requests, room_messages (chat),
//   room_chat_mutes (an admin muted someone in one room's chat).
// - gifts: animation_url (Lottie) and a longer icon (emoji or image URL); gift_sends.quantity.
// - banners: the promo carousel in /config.

const userRef = (t, name, { nullable = false, onDelete = 'CASCADE' } = {}) => {
  const c = t.integer(name).unsigned();
  (nullable ? c.nullable() : c.notNullable()).references('id').inTable('users').onDelete(onDelete);
};

export async function up(knex) {
  const now = knex.fn.now(3);

  await knex.schema.alterTable('users', (t) => {
    t.datetime('host_approved_at', { precision: 3 }).nullable();
    t.integer('rating_sum').unsigned().notNullable().defaultTo(0);
    t.integer('rating_count').unsigned().notNullable().defaultTo(0);
    t.decimal('popularity_score', 6, 2).notNullable().defaultTo(0);
    t.smallint('level').unsigned().notNullable().defaultTo(0);
    t.string('languages', 200).nullable();
    t.boolean('is_boosted').notNullable().defaultTo(false);
    t.tinyint('boost').unsigned().notNullable().defaultTo(0);
    t.enu('frame', ['king', 'queen', 'vip']).nullable();
    t.index(['host_verification', 'status', 'host_approved_at']);
  });
  // Hosts approved before this update: the date of their approved application.
  await knex.raw(`
    UPDATE users u
    JOIN (SELECT user_id, MAX(reviewed_at) AS at FROM host_verifications WHERE status = 'approved' GROUP BY user_id) v ON v.user_id = u.id
    SET u.host_approved_at = COALESCE(v.at, u.created_at)
    WHERE u.host_verification = 'approved'`);
  await knex('users').where({ host_verification: 'approved' }).whereNull('host_approved_at').update({ host_approved_at: knex.ref('created_at') });

  await knex.schema.createTable('host_media', (t) => {
    t.increments('id');
    userRef(t, 'user_id');
    t.enu('kind', ['photo', 'video']).notNullable();
    t.string('file', 200).notNullable();
    t.string('thumb_file', 200).nullable();
    t.integer('duration_ms').unsigned().nullable();
    t.enu('status', ['pending', 'approved', 'rejected']).notNullable().defaultTo('pending');
    t.string('reject_reason', 200).nullable();
    t.integer('sort_order').notNullable().defaultTo(0);
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    t.datetime('reviewed_at', { precision: 3 }).nullable();
    t.integer('reviewed_by').unsigned().nullable().references('id').inTable('admins');
    t.index(['user_id', 'status']);
    t.index(['status', 'id']);
  });

  await knex.schema.createTable('call_ratings', (t) => {
    t.increments('id');
    t.integer('call_id').unsigned().notNullable().unique().references('id').inTable('calls').onDelete('CASCADE');
    userRef(t, 'rater_id');
    userRef(t, 'host_id');
    t.tinyint('stars').unsigned().notNullable();
    t.string('comment', 300).nullable();
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    t.index(['host_id', 'created_at']);
  });

  await knex.schema.alterTable('rooms', (t) => {
    t.string('notice', 200).nullable();
  });

  // A row only for a seat that has someone on it, or is muted or locked.
  await knex.schema.createTable('room_seats', (t) => {
    t.integer('room_id').unsigned().notNullable().references('id').inTable('rooms').onDelete('CASCADE');
    t.tinyint('seat_index').unsigned().notNullable();
    userRef(t, 'user_id', { nullable: true, onDelete: 'SET NULL' });
    t.boolean('muted').notNullable().defaultTo(false);
    // Muted by the host: the seat holder cannot unmute themselves.
    t.boolean('muted_by_host').notNullable().defaultTo(false);
    t.boolean('locked').notNullable().defaultTo(false);
    t.primary(['room_id', 'seat_index']);
    t.unique(['room_id', 'user_id']);
  });

  await knex.schema.createTable('room_seat_requests', (t) => {
    t.increments('id');
    t.integer('room_id').unsigned().notNullable().references('id').inTable('rooms').onDelete('CASCADE');
    userRef(t, 'user_id');
    t.tinyint('seat_index').unsigned().nullable();
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    t.unique(['room_id', 'user_id']);
  });

  await knex.schema.createTable('room_messages', (t) => {
    t.bigIncrements('id');
    t.integer('room_id').unsigned().notNullable().references('id').inTable('rooms').onDelete('CASCADE');
    userRef(t, 'user_id');
    t.enu('type', ['text', 'gift', 'join', 'system']).notNullable();
    t.string('text', 300).notNullable().defaultTo('');
    t.integer('gift_id').unsigned().nullable().references('id').inTable('gifts');
    t.smallint('quantity').unsigned().notNullable().defaultTo(1);
    userRef(t, 'recipient_id', { nullable: true, onDelete: 'SET NULL' });
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    t.datetime('deleted_at', { precision: 3 }).nullable();
    t.integer('deleted_by').unsigned().nullable().references('id').inTable('admins');
    t.index(['room_id', 'id']);
    t.index(['room_id', 'user_id', 'created_at']);
  });

  await knex.schema.createTable('room_chat_mutes', (t) => {
    t.integer('room_id').unsigned().notNullable().references('id').inTable('rooms').onDelete('CASCADE');
    userRef(t, 'user_id');
    t.integer('admin_id').unsigned().notNullable().references('id').inTable('admins');
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    t.primary(['room_id', 'user_id']);
  });

  await knex.raw('ALTER TABLE gifts MODIFY icon VARCHAR(500) NOT NULL');
  await knex.schema.alterTable('gifts', (t) => {
    t.string('animation_url', 500).nullable();
  });
  await knex.schema.alterTable('gift_sends', (t) => {
    t.smallint('quantity').unsigned().notNullable().defaultTo(1);
    t.index(['host_id', 'created_at']);
  });

  await knex.schema.createTable('banners', (t) => {
    t.increments('id');
    t.string('title', 60).notNullable();
    t.string('subtitle', 120).notNullable().defaultTo('');
    t.string('image_url', 500).notNullable();
    t.string('action', 500).notNullable().defaultTo('');
    t.integer('sort_order').notNullable().defaultTo(0);
    t.boolean('is_active').notNullable().defaultTo(true);
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(now);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('banners');
  // MySQL lets the (host_id, created_at) index serve the host_id foreign key and drops the key's
  // own index, so give the key a plain index again before dropping the pair.
  await knex.schema.alterTable('gift_sends', (t) => {
    t.index(['host_id']);
  });
  await knex.schema.alterTable('gift_sends', (t) => {
    t.dropIndex(['host_id', 'created_at']);
    t.dropColumn('quantity');
  });
  await knex.schema.alterTable('gifts', (t) => {
    t.dropColumn('animation_url');
  });
  await knex('gifts').whereRaw('CHAR_LENGTH(icon) > 16').update({ icon: '🎁' });
  await knex.raw('ALTER TABLE gifts MODIFY icon VARCHAR(16) NOT NULL');
  await knex.schema.dropTableIfExists('room_chat_mutes');
  await knex.schema.dropTableIfExists('room_messages');
  await knex.schema.dropTableIfExists('room_seat_requests');
  await knex.schema.dropTableIfExists('room_seats');
  await knex.schema.alterTable('rooms', (t) => {
    t.dropColumn('notice');
  });
  await knex.schema.dropTableIfExists('call_ratings');
  await knex.schema.dropTableIfExists('host_media');
  await knex.schema.alterTable('users', (t) => {
    t.dropIndex(['host_verification', 'status', 'host_approved_at']);
    t.dropColumn('host_approved_at');
    t.dropColumn('rating_sum');
    t.dropColumn('rating_count');
    t.dropColumn('popularity_score');
    t.dropColumn('level');
    t.dropColumn('languages');
    t.dropColumn('is_boosted');
    t.dropColumn('boost');
    t.dropColumn('frame');
  });
}
