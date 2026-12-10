import knex from 'knex';
import { env } from '../config/env.js';

// All DATETIME columns hold UTC. TINYINT(1) columns come back as booleans.
export function connectionConfig({ withDatabase = true } = {}) {
  return {
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    ...(withDatabase ? { database: env.db.database } : {}),
    timezone: 'Z',
    charset: 'utf8mb4',
    supportBigNumbers: true,
    decimalNumbers: true,
    typeCast(field, next) {
      if (field.type === 'TINY' && field.length === 1) {
        const v = field.string();
        return v === null ? null : v === '1';
      }
      return next();
    },
  };
}

export const db = knex({
  client: 'mysql2',
  connection: connectionConfig(),
  pool: {
    min: 0,
    max: 10,
    afterCreate(conn, done) {
      conn.query("SET time_zone = '+00:00'", (err) => done(err, conn));
    },
  },
});
