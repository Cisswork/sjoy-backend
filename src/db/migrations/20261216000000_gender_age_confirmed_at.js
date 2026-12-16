// Profile gender (optional) and the time the 18+ confirmation was given.
// host_verifications.gender: the gender written on the host application (optional).

export async function up(knex) {
  await knex.schema.alterTable('users', (t) => {
    t.enu('gender', ['female', 'male', 'other']).nullable();
    t.datetime('age_confirmed_at', { precision: 3 }).nullable();
  });
  // Accounts that confirmed before this column existed: the exact time was not kept, so use the
  // sign-up time (the confirmation is part of sign-up).
  await knex('users').where({ age_confirmed: true }).update({ age_confirmed_at: knex.ref('created_at') });

  await knex.schema.alterTable('host_verifications', (t) => {
    t.enu('gender', ['female', 'male', 'other']).nullable();
  });
}

export async function down(knex) {
  await knex.schema.alterTable('host_verifications', (t) => {
    t.dropColumn('gender');
  });
  await knex.schema.alterTable('users', (t) => {
    t.dropColumn('age_confirmed_at');
    t.dropColumn('gender');
  });
}
