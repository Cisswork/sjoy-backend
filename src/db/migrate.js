// Creates the database if missing, then runs pending migrations.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { env } from '../config/env.js';
import { db, connectionConfig } from './knex.js';

const here = path.dirname(fileURLToPath(import.meta.url));

try {
  const name = env.db.database;
  if (!/^[A-Za-z0-9_]+$/.test(name)) throw new Error('DB_NAME may only contain letters, numbers and _');

  const conn = await mysql.createConnection(connectionConfig({ withDatabase: false }));
  await conn.query(
    `CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  );
  await conn.end();

  const [batch, files] = await db.migrate.latest({
    directory: path.join(here, 'migrations'),
    loadExtensions: ['.js'],
  });
  console.log(files.length ? `Migrated (batch ${batch}): ${files.join(', ')}` : 'Database is up to date');
} catch (err) {
  if (err.code === 'ER_ACCESS_DENIED_ERROR' || err.code === 'AUTH_SWITCH_PLUGIN_ERROR') {
    console.error('MySQL login failed. Check DB_USER and DB_PASSWORD in .env (see README: Database user)');
  } else if (err.code === 'ECONNREFUSED') {
    console.error(`MySQL is not reachable at ${env.db.host}:${env.db.port}`);
  } else {
    console.error(err);
  }
  process.exitCode = 1;
} finally {
  await db.destroy();
}
