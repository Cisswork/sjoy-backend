import fs from 'node:fs/promises';
import { db } from '../db/knex.js';
import { env } from '../config/env.js';

// FCM push. Without FIREBASE_SERVICE_ACCOUNT_PATH the push is only logged (dev).
let messagingPromise = null;

function getMessaging() {
  if (!messagingPromise) {
    messagingPromise = (async () => {
      if (!env.firebaseServiceAccountPath) return null;
      try {
        const { initializeApp, cert } = await import('firebase-admin/app');
        const { getMessaging: fcm } = await import('firebase-admin/messaging');
        const sa = JSON.parse(await fs.readFile(env.firebaseServiceAccountPath, 'utf8'));
        return fcm(initializeApp({ credential: cert(sa) }));
      } catch (err) {
        console.error('[push] Firebase init failed:', err.message);
        return null;
      }
    })();
  }
  return messagingPromise;
}

const DEAD_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
]);

// Never throws: a failed push must not fail the request that caused it.
export async function pushToUser(userId, { title, body, data = {} }) {
  try {
    const tokens = (await db('devices').where({ user_id: userId }).select('token')).map((r) => r.token);
    if (!tokens.length) return;
    const messaging = await getMessaging();
    if (!messaging) {
      if (!env.isProd) console.log(`[push:dev] user ${userId}: ${title} - ${body}`);
      return;
    }
    const strData = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)]));
    const res = await messaging.sendEachForMulticast({
      tokens,
      notification: { title, body },
      data: strData,
      android: { priority: 'high' },
      apns: { headers: { 'apns-priority': '10' } },
    });
    const dead = res.responses
      .map((r, i) => (!r.success && DEAD_TOKEN_CODES.has(r.error?.code) ? tokens[i] : null))
      .filter(Boolean);
    if (dead.length) await db('devices').whereIn('token', dead).del();
  } catch (err) {
    console.error('[push] send failed:', err.message);
  }
}
