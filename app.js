import { createServer } from 'node:http';
import { env } from './src/config/env.js';
import { db } from './src/db/knex.js';
import { createApp } from './src/app.js';
import { initSockets } from './src/sockets/index.js';
import { startJobs } from './src/jobs/index.js';
import { initPush } from './src/services/push.js';
import { refreshLegalVersions } from './src/services/legal.js';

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
  if (!(await db.schema.hasTable('legal_pages'))) {
    console.error('Database is missing new tables. Run: npm run db:migrate');
    process.exit(1);
  }
}

await checkDatabase();
await initPush();
await refreshLegalVersions();

const server = createServer(createApp());
const io = initSockets(server);
const stopJobs = startJobs();

server.listen(env.port, () => {
  console.log(`API ready on http://localhost:${env.port}/v1 (${env.nodeEnv})`);
  if (env.otpDevCode) console.log(`[dev] OTP code for every number: ${env.otpDevCode}`);
  if (env.devRoutesKey) console.log('[dev] /v1/dev routes enabled (header x-dev-key)');
  if (env.signupBonusCoins) console.warn(`[dev] Every new account gets ${env.signupBonusCoins} free coins (SIGNUP_BONUS_COINS). Remove before launch.`);
  if (env.disconnectGraceSeconds <= 0) {
    console.warn('DISCONNECT_GRACE_SECONDS=0: calls and rooms are not ended when an app goes offline (hosts can stay busy)');
  }
  if (env.razorpay) {
    console.log(`[payments] Razorpay ready (${env.razorpay.testMode ? 'TEST' : 'LIVE'} mode)`);
    if (!env.razorpay.webhookSecret) console.warn('[payments] RAZORPAY_WEBHOOK_SECRET not set: /v1/webhooks/razorpay answers 503 (the 5-minute sync still pays orders)');
  } else {
    console.warn('RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET not set: orders stay provider "pending" (dev mark-paid only)');
  }
  if (!env.agora) console.warn('AGORA_APP_ID / AGORA_APP_CERTIFICATE not set: call and room tokens are empty (provider "pending")');
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(env.publicBaseUrl);
  if ((env.otpDevCode || env.devRoutesKey) && !local) {
    const risks = [
      env.otpDevCode && `anyone who can reach this server can log in as any number with OTP ${env.otpDevCode}`,
      env.devRoutesKey && 'anyone with the dev key can add coins and approve hosts',
    ].filter(Boolean);
    console.warn(
      `\n*** WARNING: dev shortcuts are ON and PUBLIC_BASE_URL is ${env.publicBaseUrl}.\n` +
        risks.map((r) => `*** - ${r}\n`).join('') +
        '*** Use NODE_ENV=production on a real server.\n',
    );
  }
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
