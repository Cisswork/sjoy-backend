import fs from 'node:fs/promises';
import { db } from '../db/knex.js';
import { env } from '../config/env.js';

// FCM push through firebase-admin. Without FIREBASE_SERVICE_ACCOUNT_PATH the push is only logged
// (dev). The service-account JSON is a secret: keep it in storage/ (gitignored), never in git.
let messagingPromise = null;
let projectId = null;

function getMessaging() {
  if (!messagingPromise) {
    messagingPromise = (async () => {
      if (!env.firebaseServiceAccountPath) return null;
      try {
        const { initializeApp, cert } = await import('firebase-admin/app');
        const { getMessaging: fcm } = await import('firebase-admin/messaging');
        const sa = JSON.parse(await fs.readFile(env.firebaseServiceAccountPath, 'utf8'));
        const messaging = fcm(initializeApp({ credential: cert(sa) }));
        projectId = sa.project_id ?? null;
        return messaging;
      } catch (err) {
        console.error(`[push] Firebase init failed (${env.firebaseServiceAccountPath}): ${err.message}`);
        return null;
      }
    })();
  }
  return messagingPromise;
}

// Called once at startup, so a missing or broken key shows in the logs right away.
export async function initPush() {
  if (!env.firebaseServiceAccountPath) {
    console.warn('FIREBASE_SERVICE_ACCOUNT_PATH not set: push notifications are only logged');
    return false;
  }
  const ok = !!(await getMessaging());
  if (ok) console.log(`[push] Firebase ready (project ${projectId})`);
  return ok;
}

// Tokens FCM will never deliver to again (app uninstalled, token replaced or malformed).
// A malformed token comes back as invalid-argument with this message; other invalid-argument
// errors mean a bad message, and must not wipe every token.
function isDeadToken(error) {
  if (!error) return false;
  if (error.code === 'messaging/registration-token-not-registered' || error.code === 'messaging/invalid-registration-token') return true;
  return error.code === 'messaging/invalid-argument' && /registration token/i.test(error.message ?? '');
}

// Android notification channels the app creates (see the push notes for the app team).
const CHANNELS = { 'call.incoming': 'calls', 'chat.message': 'messages' };
const channelFor = (type) => CHANNELS[type] ?? 'general';

// Devices whose login is still valid. A device of a logged-out or expired session gets nothing
// (the hourly cleanup removes it).
function liveDevices(userIds, now = new Date()) {
  return db('devices as d')
    .join('sessions as s', 's.id', 'd.session_id')
    .whereIn('d.user_id', userIds)
    .whereNull('s.revoked_at')
    .where('s.expires_at', '>', now)
    .select('d.user_id', 'd.token');
}

// FCM data values must be strings. Empty values (null, undefined) are left out.
export function stringData(data = {}) {
  return Object.fromEntries(
    Object.entries(data)
      .filter(([, v]) => v !== null && v !== undefined)
      .map(([k, v]) => [k, String(v)]),
  );
}

// Sent even when the account turned push off (GET/PATCH /me/settings): the user must hear that
// their account was suspended, blocked, reinstated or warned.
const ALWAYS_PUSHED = new Set(['account.status', 'account.warning']);

// Never throws: a failed push must not fail the request that caused it.
// ttlSeconds: drop the push if it cannot be delivered in time (an incoming call is useless later).
// Follows the account's settings: pushEnabled off sends nothing (except ALWAYS_PUSHED), and
// messagePreview off hides the text of a chat message.
// Returns what happened, for the dev test route; callers can ignore it.
export async function pushToUser(userId, { title, body, data = {}, ttlSeconds = null }) {
  const result = { firebase: false, pushEnabled: true, devices: 0, sent: 0, failed: 0, removed: 0 };
  try {
    const prefs = await db('users').where({ id: userId }).first('push_enabled', 'message_preview');
    if (prefs && !prefs.push_enabled && !ALWAYS_PUSHED.has(data.type)) {
      result.pushEnabled = false;
      return result;
    }
    if (prefs && !prefs.message_preview && data.type === 'chat.message') body = 'New message';
    const messaging = await getMessaging();
    result.firebase = !!messaging;
    const tokens = (await liveDevices([userId])).map((d) => d.token);
    result.devices = tokens.length;
    if (!tokens.length) return result;
    if (!messaging) {
      if (!env.isProd) console.log(`[push:dev] user ${userId}: ${title} - ${body}`);
      return result;
    }
    const res = await sendToTokens(messaging, tokens, { title, body, data, ttlSeconds }, `user ${userId}`);
    result.sent = res.successCount;
    result.failed = res.failureCount;
    result.removed = res.removed;
  } catch (err) {
    console.error('[push] send failed:', err.message);
  }
  return result;
}

// FCM takes at most 500 tokens in one call.
const MULTICAST_MAX = 500;

// One multicast call. Deletes the tokens FCM will never deliver to and logs other failures.
async function sendToTokens(messaging, tokens, { title, body, data = {}, ttlSeconds = null }, who) {
  const res = await messaging.sendEachForMulticast({
    tokens,
    notification: { title, body },
    data: stringData(data),
    android: {
      priority: 'high',
      ...(ttlSeconds ? { ttl: ttlSeconds * 1000 } : {}),
      notification: { channelId: channelFor(data.type), sound: 'default' },
    },
    apns: {
      headers: {
        'apns-priority': '10',
        ...(ttlSeconds ? { 'apns-expiration': String(Math.floor(Date.now() / 1000) + ttlSeconds) } : {}),
      },
      payload: { aps: { sound: 'default' } },
    },
  });
  const dead = res.responses.map((r, i) => (!r.success && isDeadToken(r.error) ? tokens[i] : null)).filter(Boolean);
  if (dead.length) await db('devices').whereIn('token', dead).del();
  for (const r of res.responses) {
    if (!r.success && !isDeadToken(r.error)) console.error(`[push] ${who}: ${r.error?.code} ${r.error?.message}`);
  }
  return { successCount: res.successCount, failureCount: res.failureCount, responses: res.responses, removed: dead.length };
}

// The same push to many accounts (admin notifications), with the same rules as pushToUser.
// Counts accounts, not phones: pushed (at least one phone took it), pushOff (notifications turned
// off), noPhone (no logged-in phone with a saved token) and failed (Firebase refused every phone,
// or the server has no Firebase key). Never throws.
export async function pushToUsers(userIds, { title, body, data = {} }) {
  const result = { pushed: 0, pushOff: 0, noPhone: 0, failed: 0 };
  if (!userIds.length) return result;
  try {
    const users = await db('users').whereIn('id', userIds).select('id', 'push_enabled');
    const on = users.filter((u) => u.push_enabled || ALWAYS_PUSHED.has(data.type)).map((u) => u.id);
    result.pushOff = users.length - on.length;
    const devices = on.length ? await liveDevices(on) : [];
    const withPhone = new Set(devices.map((d) => d.user_id));
    result.noPhone = on.length - withPhone.size;
    if (!devices.length) return result;
    const messaging = await getMessaging();
    if (!messaging) {
      if (!env.isProd) console.log(`[push:dev] ${withPhone.size} accounts: ${title} - ${body}`);
      result.failed = withPhone.size;
      return result;
    }
    const reached = new Set();
    for (let i = 0; i < devices.length; i += MULTICAST_MAX) {
      const chunk = devices.slice(i, i + MULTICAST_MAX);
      const res = await sendToTokens(messaging, chunk.map((d) => d.token), { title, body, data }, `${data.type ?? 'push'} to many`);
      res.responses.forEach((r, j) => {
        if (r.success) reached.add(chunk[j].user_id);
      });
    }
    result.pushed = reached.size;
    result.failed = withPhone.size - reached.size;
  } catch (err) {
    console.error('[push] send to many failed:', err.message);
  }
  return result;
}

// Whether the server can send pushes (it has a working Firebase key).
export async function pushReady() {
  return !!(await getMessaging());
}

// Hourly: devices whose session was logged out, expired or already cleaned up.
export async function cleanupDevices(now = new Date()) {
  const deadSessions = db('sessions').select('id').where((w) => w.whereNotNull('revoked_at').orWhere('expires_at', '<=', now));
  const [a, b] = await Promise.all([
    db('devices').whereNull('session_id').del(),
    db('devices').whereIn('session_id', deadSessions).del(),
  ]);
  return a + b;
}
