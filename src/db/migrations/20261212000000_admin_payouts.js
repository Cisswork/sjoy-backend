// Admin panel phase 2: when a payout is settled from the panel, keep the bank/UPI reference
// (UTR), the rupees actually sent and the admin who did it.

export async function up(knex) {
  await knex.schema.alterTable('payout_requests', (t) => {
    t.string('reference', 100).nullable();
    t.integer('paid_amount_inr').unsigned().nullable();
    t.integer('processed_by').unsigned().nullable().references('id').inTable('admins');
  });
}

export async function down(knex) {
  await knex.schema.alterTable('payout_requests', (t) => {
    t.dropForeign(['processed_by']);
    t.dropColumn('processed_by');
    t.dropColumn('paid_amount_inr');
    t.dropColumn('reference');
  });
}
