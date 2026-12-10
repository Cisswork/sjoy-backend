// Placeholder gifts and coin packages. Only inserts when the table is empty.
// Real names and prices come from the client; change them from the admin panel later.
import { db } from './knex.js';

const gifts = [
  { name: 'Rose', icon: '🌹', price_coins: 10, sort_order: 1 },
  { name: 'Chocolate', icon: '🍫', price_coins: 20, sort_order: 2 },
  { name: 'Teddy', icon: '🧸', price_coins: 50, sort_order: 3 },
  { name: 'Crown', icon: '👑', price_coins: 100, sort_order: 4 },
];

const packages = [
  { coins: 100, price_inr: 49, is_popular: false, sort_order: 1 },
  { coins: 250, price_inr: 99, is_popular: true, sort_order: 2 },
  { coins: 600, price_inr: 199, is_popular: false, sort_order: 3 },
  { coins: 1500, price_inr: 449, is_popular: false, sort_order: 4 },
];

async function seedIfEmpty(table, rows) {
  const { n } = await db(table).count({ n: '*' }).first();
  if (n > 0) {
    console.log(`${table}: already has ${n} rows, skipped`);
    return;
  }
  await db(table).insert(rows);
  console.log(`${table}: inserted ${rows.length} rows`);
}

try {
  await seedIfEmpty('gifts', gifts);
  await seedIfEmpty('coin_packages', packages);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
