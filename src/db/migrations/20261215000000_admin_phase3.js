// Admin panel phase 3.
// reports: who the report is about (subject), and the admin's review (outcome, note, who, when).
// coin_adjustments: coins added or removed by an admin (refunds, fixing mistakes), with the reason.

export async function up(knex) {
  await knex.schema.alterTable('reports', (t) => {
    // The person the report is about: the reported user, the other side of a reported call,
    // or the host of a reported room. Null only if it cannot be worked out.
    t.integer('subject_user_id').unsigned().nullable().references('id').inTable('users');
    t.string('outcome', 20).nullable(); // dismissed | warned | suspended | blocked
    t.string('admin_note', 500).nullable();
    t.integer('reviewed_by').unsigned().nullable().references('id').inTable('admins');
    t.datetime('reviewed_at', { precision: 3 }).nullable();
    t.index(['subject_user_id', 'status']);
  });

  // Fill subject_user_id for reports made before this migration.
  await knex('reports').where({ target_type: 'user' }).update({ subject_user_id: knex.ref('target_id') });
  await knex.raw(
    `UPDATE reports r JOIN calls c ON c.id = r.target_id
     SET r.subject_user_id = IF(c.caller_id = r.reporter_id, c.callee_id, c.caller_id)
     WHERE r.target_type = 'call'`,
  );
  await knex.raw(
    `UPDATE reports r JOIN rooms m ON m.id = r.target_id
     SET r.subject_user_id = m.host_id
     WHERE r.target_type = 'room'`,
  );

  await knex.schema.createTable('coin_adjustments', (t) => {
    t.increments('id');
    t.integer('user_id').unsigned().notNullable().references('id').inTable('users');
    t.enu('direction', ['credit', 'debit']).notNullable();
    t.enu('kind', ['refund', 'correction']).notNullable();
    t.integer('coins').unsigned().notNullable();
    t.integer('balance_after').unsigned().notNullable();
    t.string('reason', 500).notNullable();
    t.integer('admin_id').unsigned().notNullable().references('id').inTable('admins');
    t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(knex.fn.now(3));
    t.index(['user_id', 'id']);
  });
  // Ledger rows point at coin_adjustments ids (ref_id, and the key adjust:<id>). Never hand out an id
  // that an older ledger row already uses.
  const used = await knex('wallet_ledger').where({ ref_type: 'adjustment' }).max({ n: 'ref_id' }).first();
  if (used?.n) await knex.raw('ALTER TABLE coin_adjustments AUTO_INCREMENT = ?', [Number(used.n) + 1]);
}

export async function down(knex) {
  // The reason and admin behind each manual coin change live only in coin_adjustments.
  const made = await knex('coin_adjustments').count({ n: '*' }).first();
  if (Number(made?.n) > 0) {
    throw new Error(`coin_adjustments has ${made.n} rows (the reasons for manual coin changes); not dropping it. Back it up and empty it first if you really mean to roll back.`);
  }
  await knex.schema.dropTable('coin_adjustments');
  await knex.schema.alterTable('reports', (t) => {
    t.dropForeign(['subject_user_id']);
    t.dropForeign(['reviewed_by']);
    t.dropIndex(['subject_user_id', 'status']);
    t.dropColumn('reviewed_at');
    t.dropColumn('reviewed_by');
    t.dropColumn('admin_note');
    t.dropColumn('outcome');
    t.dropColumn('subject_user_id');
  });
}
