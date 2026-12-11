// Creates the database if missing, then runs pending migrations.
// Hosted databases (panel-created, e.g. "sjoy-db") already exist and their user usually has no
// global CREATE right, so CREATE DATABASE only runs when the database is really missing.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { env } from '../config/env.js';
import { db, connectionConfig } from './knex.js';

const here = path.dirname(fileURLToPath(import.meta.url));

async function ensureDatabase(name) {
  try {
    const conn = await mysql.createConnection(connectionConfig());
    await conn.end();
    return;
  } catch (err) {
    if (err.code !== 'ER_BAD_DB_ERROR') throw err;
  }
  const conn = await mysql.createConnection(connectionConfig({ withDatabase: false }));
  try {
    await conn.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    console.log(`Created database ${name}`);
  } finally {
    await conn.end();
  }
}

try {
  const name = env.db.database;
  if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new Error('DB_NAME may only contain letters, numbers, _ and -');

  await ensureDatabase(name);

  const [batch, files] = await db.migrate.latest({
    directory: path.join(here, 'migrations'),
    loadExtensions: ['.js'],
  });
  console.log(files.length ? `Migrated (batch ${batch}): ${files.join(', ')}` : 'Database is up to date');
} catch (err) {
  if (err.code === 'ER_ACCESS_DENIED_ERROR' || err.code === 'AUTH_SWITCH_PLUGIN_ERROR') {
    console.error('MySQL login failed. Check DB_USER and DB_PASSWORD in .env (see README: Database user)');
  } else if (err.code === 'ER_DBACCESS_DENIED_ERROR') {
    console.error(`DB_USER has no access to database ${env.db.database}. Create it in the hosting panel and grant access.`);
  } else if (err.code === 'ECONNREFUSED') {
    console.error(`MySQL is not reachable at ${env.db.host}:${env.db.port}`);
  } else {
    console.error(err);
  }
  process.exitCode = 1;
} finally {
  await db.destroy();
}
