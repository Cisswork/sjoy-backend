import { createServer } from 'node:http';
import { env } from './src/config/env.js';
import { db } from './src/db/knex.js';
import { createApp } from './src/app.js';
import { initSockets } from './src/sockets/index.js';
import { startJobs } from './src/jobs/index.js';

async function checkDatabase() {
  try {
    await db.raw('select 1');
  } catch (err) {
    console.error(`Cannot connect to MySQL (${err.code ?? err.message}). Check DB_* in .env`);
    process.exit(1);
  }
  if (!(await db.schema.hasTable('users'))) {
    console.error('Database has no tables. Run: npm run db:setup');
    process.exit(1);
  }
}

await checkDatabase();

const server = createServer(createApp());
const io = initSockets(server);
const stopJobs = startJobs();

server.listen(env.port, () => {
  console.log(`API ready on http://localhost:${env.port}/v1 (${env.nodeEnv})`);
  if (env.otpDevCode) console.log(`[dev] OTP code for every number: ${env.otpDevCode}`);
  if (env.devRoutesKey) console.log('[dev] /v1/dev routes enabled (header x-dev-key)');
});

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log(`${signal} received, shutting down`);
  stopJobs();
  io.close();
  server.close();
  await db.destroy();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
