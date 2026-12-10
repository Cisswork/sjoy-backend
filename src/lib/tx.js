import { db } from '../db/knex.js';

// Runs fn in a transaction and retries when MySQL picks it as a deadlock victim.
export async function withTx(fn, retries = 2) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.transaction(fn);
    } catch (err) {
      const deadlock = err && (err.code === 'ER_LOCK_DEADLOCK' || err.errno === 1213);
      if (deadlock && attempt < retries) continue;
      throw err;
    }
  }
}
