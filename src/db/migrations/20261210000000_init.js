// Initial schema. All times are UTC DATETIME(3). Coins are integers. Money is integer INR rupees.

export async function up(knex) {
  const now = knex.fn.now(3);
  const createdAt = (t) => t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
  const updatedAt = (t) => t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(now);
  const dt = (t, name) => t.datetime(name, { precision: 3 }).nullable();
  const ref = (t, name, table = 'users', { nullable = false, big = false, onDelete } = {}) => {
    const col = (big ? t.bigInteger(name) : t.integer(name)).unsigned();
    if (nullable) col.nullable();
    else col.notNullable();
    const fk = col.references('id').inTable(table);
    if (onDelete) fk.onDelete(onDelete);
    return col;
  };

  await knex.schema.createTable('users', (t) => {
    t.increments('id');
    t.string('country_iso', 2).notNullable();
    t.string('dial_code', 4).notNullable();
    t.string('phone', 15).notNullable();
    t.string('display_name', 32).notNullable().defaultTo('');
    t.string('bio', 160).notNullable().defaultTo('');
    t.string('avatar_url', 500).notNullable().defaultTo('');
    t.boolean('age_confirmed').notNullable().defaultTo(false);
    t.enu('status', ['active', 'suspended', 'blocked']).notNullable().defaultTo('active');
    dt(t, 'vip_expires_at');
    t.enu('host_verification', ['none', 'pending', 'approved', 'rejected']).notNullable().defaultTo('none');
    t.enu('availability', ['online', 'offline', 'busy']).notNullable().defaultTo('offline');
    // What the host chose (online/offline). "busy" is computed from calls and rooms.
    t.boolean('host_online_pref').notNullable().defaultTo(false);
    t.integer('coin_balance').unsigned().notNullable().defaultTo(0);
    t.integer('earnings_balance').unsigned().notNullable().defaultTo(0);
    createdAt(t);
    updatedAt(t);
    t.unique(['dial_code', 'phone']);
    t.index(['host_verification', 'availability']);
  });

  await knex.schema.createTable('otp_codes', (t) => {
    t.bigIncrements('id');
    t.string('dial_code', 4).notNullable();
    t.string('phone', 15).notNullable();
    t.string('code_hash', 64).notNullable();
    t.tinyint('attempts').unsigned().notNullable().defaultTo(0);
    t.datetime('expires_at', { precision: 3 }).notNullable();
    dt(t, 'consumed_at');
    createdAt(t);
    t.index(['dial_code', 'phone', 'created_at']);
  });

  await knex.schema.createTable('sessions', (t) => {
    t.increments('id');
    ref(t, 'user_id', 'users', { onDelete: 'CASCADE' });
    t.string('refresh_hash', 64).notNullable().unique();
    t.datetime('expires_at', { precision: 3 }).notNullable();
    dt(t, 'revoked_at');
    dt(t, 'last_used_at');
    createdAt(t);
    t.index(['user_id']);
  });

  await knex.schema.createTable('devices', (t) => {
    t.increments('id');
    ref(t, 'user_id', 'users', { onDelete: 'CASCADE' });
    ref(t, 'session_id', 'sessions', { nullable: true, onDelete: 'SET NULL' });
    t.string('token', 512).notNullable().unique();
    t.enu('platform', ['android', 'ios']).notNullable();
    updatedAt(t);
    t.index(['user_id']);
  });

  await knex.schema.createTable('settings', (t) => {
    t.string('key', 64).primary();
    t.text('value').notNullable();
    updatedAt(t);
  });

  await knex.schema.createTable('host_verifications', (t) => {
    t.increments('id');
    ref(t, 'user_id');
    t.tinyint('age').unsigned().notNullable();
    t.string('full_name', 80).notNullable();
    t.string('identity_file', 255).notNullable();
    t.string('age_proof_file', 255).notNullable();
    t.enu('status', ['pending', 'approved', 'rejected']).notNullable().defaultTo('pending');
    t.string('reject_reason', 500).nullable();
    t.datetime('submitted_at', { precision: 3 }).notNullable().defaultTo(now);
    dt(t, 'reviewed_at');
    t.index(['user_id', 'id']);
    t.index(['status']);
  });

  await knex.schema.createTable('blocks', (t) => {
    ref(t, 'blocker_id');
    ref(t, 'blocked_id');
    createdAt(t);
    t.primary(['blocker_id', 'blocked_id']);
    t.index(['blocked_id']);
  });

  await knex.schema.createTable('conversations', (t) => {
    t.increments('id');
    ref(t, 'user_a_id'); // always the smaller user id
    ref(t, 'user_b_id');
    t.bigInteger('a_last_read_message_id').unsigned().notNullable().defaultTo(0);
    t.bigInteger('b_last_read_message_id').unsigned().notNullable().defaultTo(0);
    t.bigInteger('last_message_id').unsigned().nullable();
    t.datetime('last_activity_at', { precision: 3 }).notNullable().defaultTo(now);
    createdAt(t);
    t.unique(['user_a_id', 'user_b_id']);
    t.index(['user_a_id', 'last_activity_at']);
    t.index(['user_b_id', 'last_activity_at']);
  });

  await knex.schema.createTable('messages', (t) => {
    t.bigIncrements('id');
    ref(t, 'conversation_id', 'conversations');
    ref(t, 'sender_id');
    t.enu('type', ['text', 'voice']).notNullable();
    t.text('text').nullable();
    t.string('voice_file', 255).nullable();
    t.smallint('duration_seconds').unsigned().nullable();
    createdAt(t);
    t.index(['conversation_id', 'id']);
  });

  await knex.schema.createTable('calls', (t) => {
    t.increments('id');
    ref(t, 'caller_id');
    ref(t, 'callee_id');
    t.enu('type', ['voice', 'video']).notNullable();
    t.enu('source', ['direct', 'match']).notNullable().defaultTo('direct');
    t.enu('status', ['ringing', 'active', 'ended', 'rejected', 'cancelled', 'missed']).notNullable();
    t.enu('end_reason', ['hangup', 'rejected', 'cancelled', 'missed', 'insufficient_coins', 'admin']).nullable();
    // Snapshot of config at call creation. A later config change never rewrites a call.
    t.integer('rate_per_minute').unsigned().notNullable();
    t.tinyint('host_share_percent').unsigned().notNullable();
    t.integer('minutes_charged').unsigned().notNullable().defaultTo(0);
    t.integer('coins_charged').unsigned().notNullable().defaultTo(0);
    t.integer('host_earned').unsigned().notNullable().defaultTo(0);
    t.integer('platform_earned').unsigned().notNullable().defaultTo(0);
    dt(t, 'next_charge_at');
    createdAt(t);
    dt(t, 'started_at');
    dt(t, 'ended_at');
    t.index(['status', 'next_charge_at']);
    t.index(['status', 'created_at']);
    t.index(['caller_id', 'id']);
    t.index(['callee_id', 'id']);
  });

  // One row per billed minute. The unique key makes a double charge impossible.
  await knex.schema.createTable('call_charges', (t) => {
    t.bigIncrements('id');
    ref(t, 'call_id', 'calls');
    t.integer('minute_index').unsigned().notNullable();
    t.integer('coins').unsigned().notNullable();
    t.integer('host_coins').unsigned().notNullable();
    t.integer('platform_coins').unsigned().notNullable();
    createdAt(t);
    t.unique(['call_id', 'minute_index']);
  });

  await knex.schema.createTable('coin_packages', (t) => {
    t.increments('id');
    t.integer('coins').unsigned().notNullable();
    t.integer('price_inr').unsigned().notNullable();
    t.boolean('is_popular').notNullable().defaultTo(false);
    t.boolean('is_active').notNullable().defaultTo(true);
    t.integer('sort_order').notNullable().defaultTo(0);
    createdAt(t);
  });

  await knex.schema.createTable('payment_orders', (t) => {
    t.increments('id');
    ref(t, 'user_id');
    t.enu('purpose', ['coins', 'vip']).notNullable();
    ref(t, 'package_id', 'coin_packages', { nullable: true });
    t.integer('amount_inr').unsigned().notNullable();
    t.integer('coins').unsigned().nullable();
    t.integer('vip_days').unsigned().nullable();
    t.enu('status', ['pending', 'paid', 'failed']).notNullable().defaultTo('pending');
    t.string('provider', 20).notNullable().defaultTo('pending');
    t.string('provider_order_id', 100).nullable().unique();
    t.string('provider_payment_id', 100).nullable();
    createdAt(t);
    updatedAt(t);
    dt(t, 'paid_at');
    t.index(['user_id', 'id']);
  });

  // The user's coin wallet. Every coin movement has a row.
  await knex.schema.createTable('wallet_ledger', (t) => {
    t.bigIncrements('id');
    ref(t, 'user_id');
    t.enu('type', ['purchase', 'call_charge', 'room_entry', 'gift', 'vip', 'refund', 'correction']).notNullable();
    t.enu('direction', ['credit', 'debit']).notNullable();
    t.integer('coins').unsigned().notNullable();
    t.string('title', 120).notNullable();
    t.enu('status', ['pending', 'success', 'failed']).notNullable();
    t.string('ref_type', 30).notNullable();
    t.bigInteger('ref_id').unsigned().notNullable();
    t.string('idempotency_key', 100).notNullable().unique();
    createdAt(t);
    updatedAt(t);
    t.index(['user_id', 'id']);
  });

  // The host's earnings balance. Separate from coin_balance.
  await knex.schema.createTable('earnings_ledger', (t) => {
    t.bigIncrements('id');
    ref(t, 'user_id');
    t.enu('type', ['call_earn', 'room_entry_earn', 'gift_earn', 'payout', 'payout_reversal']).notNullable();
    t.enu('direction', ['credit', 'debit']).notNullable();
    t.integer('coins').unsigned().notNullable();
    t.string('title', 120).notNullable();
    t.string('ref_type', 30).notNullable();
    t.bigInteger('ref_id').unsigned().notNullable();
    t.string('idempotency_key', 100).notNullable().unique();
    createdAt(t);
    updatedAt(t);
    t.index(['user_id', 'id']);
    t.index(['user_id', 'type', 'created_at']);
  });

  await knex.schema.createTable('rooms', (t) => {
    t.increments('id');
    ref(t, 'host_id');
    t.string('name', 32).notNullable();
    t.enu('status', ['live', 'ended']).notNullable().defaultTo('live');
    t.boolean('is_paid').notNullable().defaultTo(false);
    createdAt(t);
    dt(t, 'ended_at');
    t.index(['status', 'id']);
    t.index(['host_id', 'status']);
  });

  // One row per join. left_at NULL = currently inside.
  await knex.schema.createTable('room_participants', (t) => {
    t.bigIncrements('id');
    ref(t, 'room_id', 'rooms');
    ref(t, 'user_id');
    t.integer('entry_fee').unsigned().notNullable().defaultTo(0);
    t.integer('host_share').unsigned().notNullable().defaultTo(0);
    t.integer('platform_share').unsigned().notNullable().defaultTo(0);
    t.datetime('joined_at', { precision: 3 }).notNullable().defaultTo(now);
    dt(t, 'left_at');
    t.boolean('removed').notNullable().defaultTo(false);
    t.index(['room_id', 'left_at']);
    t.index(['user_id', 'left_at']);
  });

  await knex.schema.createTable('gifts', (t) => {
    t.increments('id');
    t.string('name', 40).notNullable();
    t.string('icon', 16).notNullable();
    t.integer('price_coins').unsigned().notNullable();
    t.boolean('is_active').notNullable().defaultTo(true);
    t.integer('sort_order').notNullable().defaultTo(0);
    createdAt(t);
  });

  await knex.schema.createTable('gift_sends', (t) => {
    t.bigIncrements('id');
    ref(t, 'room_id', 'rooms');
    ref(t, 'gift_id', 'gifts');
    ref(t, 'sender_id');
    ref(t, 'host_id');
    t.integer('price_coins').unsigned().notNullable();
    t.integer('host_share').unsigned().notNullable();
    t.integer('platform_share').unsigned().notNullable();
    createdAt(t);
    t.index(['room_id', 'id']);
  });

  await knex.schema.createTable('match_searches', (t) => {
    t.increments('id');
    ref(t, 'user_id');
    t.enu('status', ['searching', 'offered', 'matched', 'left']).notNullable();
    createdAt(t);
    updatedAt(t);
    t.index(['user_id', 'status']);
  });

  await knex.schema.createTable('match_offers', (t) => {
    t.increments('id');
    ref(t, 'search_id', 'match_searches');
    ref(t, 'user_id');
    ref(t, 'host_id');
    t.enu('status', ['offered', 'accepted', 'skipped', 'declined', 'expired', 'cancelled']).notNullable();
    t.datetime('expires_at', { precision: 3 }).notNullable();
    ref(t, 'call_id', 'calls', { nullable: true });
    createdAt(t);
    t.index(['host_id', 'status', 'expires_at']);
    t.index(['search_id']);
  });

  await knex.schema.createTable('payout_requests', (t) => {
    t.increments('id');
    ref(t, 'host_id');
    t.integer('coins').unsigned().notNullable();
    t.enu('method', ['upi', 'bank']).notNullable();
    t.text('details').notNullable(); // JSON
    t.enu('status', ['pending', 'paid', 'rejected']).notNullable().defaultTo('pending');
    t.string('reject_reason', 500).nullable();
    createdAt(t);
    dt(t, 'processed_at');
    t.index(['host_id', 'id']);
    t.index(['status']);
  });

  await knex.schema.createTable('reports', (t) => {
    t.increments('id');
    ref(t, 'reporter_id');
    t.enu('target_type', ['user', 'call', 'room']).notNullable();
    t.integer('target_id').unsigned().notNullable();
    t.enu('context_type', ['chat', 'call', 'room']).notNullable();
    t.integer('context_id').unsigned().notNullable();
    t.string('reason', 60).notNullable();
    t.string('details', 1000).notNullable().defaultTo('');
    t.enu('status', ['open', 'reviewed', 'closed']).notNullable().defaultTo('open');
    createdAt(t);
    t.index(['status', 'id']);
  });

  const defaults = {
    voiceCoinsPerMinute: 4,
    videoCoinsPerMinute: 6,
    hostSharePercent: 40,
    vipName: 'VIP',
    vipPriceInr: 299,
    vipValidityDays: 30,
    vipBenefits: ['VIP badge on your profile, in chat, and in voice rooms'],
    roomEntryFeeCoins: null,
  };
  await knex('settings').insert(
    Object.entries(defaults).map(([key, value]) => ({ key, value: JSON.stringify(value) })),
  );
}

export async function down(knex) {
  const tables = [
    'reports',
    'payout_requests',
    'match_offers',
    'match_searches',
    'gift_sends',
    'gifts',
    'room_participants',
    'rooms',
    'earnings_ledger',
    'wallet_ledger',
    'payment_orders',
    'coin_packages',
    'call_charges',
    'calls',
    'messages',
    'conversations',
    'blocks',
    'host_verifications',
    'settings',
    'devices',
    'sessions',
    'otp_codes',
    'users',
  ];
  for (const t of tables) await knex.schema.dropTableIfExists(t);
}
