import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
dotenv.config({ path: path.join(rootDir, '.env'), quiet: true });

function str(name, fallback = '') {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

function int(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n)) throw new Error(`Env ${name} must be an integer`);
  return n;
}

function bool(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return raw === 'true' || raw === '1';
}

// Unset NODE_ENV means production, so a server started without it never runs with dev shortcuts.
const nodeEnv = str('NODE_ENV', 'production');
const isProd = nodeEnv === 'production';
// Dev shortcuts (fixed OTP, /v1/dev routes) need NODE_ENV=development exactly, not just "not production".
const isDev = nodeEnv === 'development';
const port = int('PORT', 3115);

function secret(name) {
  const v = str(name);
  const weak = !v || v.startsWith('change-me') || (isProd && v.length < 32);
  if (weak) throw new Error(`Env ${name} must be set to a random value (32+ characters)`);
  return v;
}

const otpDevCode = isDev ? str('OTP_DEV_CODE') || null : null;
if (otpDevCode && !/^\d{6}$/.test(otpDevCode)) throw new Error('OTP_DEV_CODE must be 6 digits');

// TESTING ONLY: free coins for every new account. Development server only, so a production
// server never gives them away even if the line is left in .env.
const signupBonusCoins = isDev ? int('SIGNUP_BONUS_COINS', 0) : 0;
if (signupBonusCoins < 0 || signupBonusCoins > 100000) throw new Error('SIGNUP_BONUS_COINS must be between 0 and 100000');

const devRoutesEnabled = isDev && bool('ENABLE_DEV_ROUTES', false);
const devRoutesKey = devRoutesEnabled ? str('DEV_ROUTES_KEY') : '';
if (devRoutesEnabled && (!devRoutesKey || devRoutesKey.startsWith('change-me'))) {
  throw new Error('ENABLE_DEV_ROUTES=true needs DEV_ROUTES_KEY set to a random value');
}

// Agora (voice/video). Both or neither: without them calls still work, but the token is empty
// (provider "pending"), so the apps cannot connect audio/video.
const agoraAppId = str('AGORA_APP_ID').trim();
const agoraAppCertificate = str('AGORA_APP_CERTIFICATE').trim();
if (Boolean(agoraAppId) !== Boolean(agoraAppCertificate)) {
  throw new Error('Set both AGORA_APP_ID and AGORA_APP_CERTIFICATE, or neither');
}
for (const [name, v] of [['AGORA_APP_ID', agoraAppId], ['AGORA_APP_CERTIFICATE', agoraAppCertificate]]) {
  if (v && !/^[0-9a-f]{32}$/i.test(v)) throw new Error(`${name} must be the 32-character value from the Agora console`);
}

// Razorpay (coins and VIP). Key id + key secret, or neither: without them orders stay provider
// "pending" and only the dev mark-paid route pays them. The webhook secret is set in the Razorpay
// dashboard when the webhook is added. RAZORPAY_API_BASE is only for tests (a local mock).
const razorpayKeyId = str('RAZORPAY_KEY_ID').trim();
const razorpayKeySecret = str('RAZORPAY_KEY_SECRET').trim();
if (Boolean(razorpayKeyId) !== Boolean(razorpayKeySecret)) {
  throw new Error('Set both RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET, or neither');
}
if (razorpayKeyId && !/^rzp_(test|live)_[A-Za-z0-9]+$/.test(razorpayKeyId)) {
  throw new Error('RAZORPAY_KEY_ID must be the key id from the Razorpay dashboard (rzp_test_... or rzp_live_...)');
}
const razorpay = razorpayKeyId
  ? Object.freeze({
      keyId: razorpayKeyId,
      keySecret: razorpayKeySecret,
      webhookSecret: str('RAZORPAY_WEBHOOK_SECRET').trim() || null,
      testMode: razorpayKeyId.startsWith('rzp_test_'),
      apiBase: (!isProd && str('RAZORPAY_API_BASE').trim()) || 'https://api.razorpay.com',
    })
  : null;

export const env = Object.freeze({
  nodeEnv,
  isProd,
  isDev,
  port,
  publicBaseUrl: str('PUBLIC_BASE_URL', `http://localhost:${port}`).replace(/\/+$/, ''),
  trustProxy: int('TRUST_PROXY', 0),
  corsOrigins: str('CORS_ORIGINS')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  db: Object.freeze({
    host: str('DB_HOST', '127.0.0.1'),
    port: int('DB_PORT', 3306),
    user: str('DB_USER', 'root'),
    password: str('DB_PASSWORD'),
    database: str('DB_NAME', 'video_calling'),
  }),
  jwtAccessSecret: secret('JWT_ACCESS_SECRET'),
  otpSecret: secret('OTP_SECRET'),
  // Encrypts payout bank/UPI details at rest. Changing it makes old payout details unreadable.
  dataEncryptionKey: secret('DATA_ENCRYPTION_KEY'),
  accessTokenTtlSeconds: int('ACCESS_TOKEN_TTL_SECONDS', 3600),
  refreshTokenTtlDays: int('REFRESH_TOKEN_TTL_DAYS', 30),
  otpDevCode,
  signupBonusCoins,
  devRoutesKey: devRoutesEnabled ? devRoutesKey : null,
  // Swagger UI at /docs. On by default except in production.
  apiDocs: bool('API_DOCS', !isProd),
  billingIntervalSeconds: int('BILLING_INTERVAL_SECONDS', 60),
  ringTimeoutSeconds: int('RING_TIMEOUT_SECONDS', 30),
  matchOfferSeconds: int('MATCH_OFFER_SECONDS', 20),
  disconnectGraceSeconds: int('DISCONNECT_GRACE_SECONDS', 60),
  roomEmptyMinutes: int('ROOM_EMPTY_MINUTES', 30),
  reportingUtcOffsetMinutes: int('REPORTING_UTC_OFFSET_MINUTES', 330),
  // Firebase service-account JSON for push. A relative path starts at the project folder.
  firebaseServiceAccountPath: str('FIREBASE_SERVICE_ACCOUNT_PATH') ? path.resolve(rootDir, str('FIREBASE_SERVICE_ACCOUNT_PATH')) : null,
  // ffmpeg for host cover videos. Empty: the ffmpeg-static package, else ffmpeg on the PATH.
  ffmpegPath: str('FFMPEG_PATH') || null,
  razorpay,
  agora: agoraAppId ? Object.freeze({ appId: agoraAppId, appCertificate: agoraAppCertificate }) : null,
  rootDir,
  uploadsDir: path.join(rootDir, 'uploads'),
  privateDir: path.join(rootDir, 'storage', 'private'),
});
