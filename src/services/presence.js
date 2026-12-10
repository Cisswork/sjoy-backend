// Safety net for money: if an account's socket stays disconnected for DISCONNECT_GRACE_SECONDS,
// its open calls end (so the caller is not billed for a dead call), it leaves rooms,
// its live room ends and its match search stops. Only runs for apps that connected a socket.
import { env } from '../config/env.js';
import { isUserConnected } from './realtime.js';
import { openCallIdsFor, forceEndCall } from './calls.js';
import { dropUserFromRooms } from './rooms.js';
import { cancelSearchesFor } from './match.js';

const timers = new Map();

export function onSocketConnected(userId) {
  const t = timers.get(userId);
  if (t) {
    clearTimeout(t);
    timers.delete(userId);
  }
}

export function onSocketDisconnected(userId) {
  if (env.disconnectGraceSeconds <= 0) return;
  onSocketConnected(userId);
  const t = setTimeout(async () => {
    timers.delete(userId);
    try {
      if (await isUserConnected(userId)) return;
      await handleUserGone(userId);
    } catch (err) {
      console.error(`[presence] user ${userId}`, err);
    }
  }, env.disconnectGraceSeconds * 1000);
  timers.set(userId, t);
}

async function handleUserGone(userId) {
  for (const c of await openCallIdsFor(userId)) {
    // A ringing call where this user is the host is left to the ring timeout.
    if (c.status === 'ringing' && c.caller_id !== userId) continue;
    await forceEndCall(c.id, 'hangup');
  }
  await dropUserFromRooms(userId);
  await cancelSearchesFor(userId);
}
