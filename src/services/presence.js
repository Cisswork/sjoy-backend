// Safety net for money: if an account's socket stays disconnected for DISCONNECT_GRACE_SECONDS,
// its open calls end (so the caller is not billed for a dead call), it leaves rooms,
// its live room ends and its match search stops.
//
// Timers live in memory, so after a restart (or for an app that never connected a socket) no
// disconnect event ever arrives. sweepDisconnected() covers that: the jobs loop runs it and it
// starts the same grace timer for every busy account that has no socket.
// Single server only: isUserConnected sees this process's sockets (no Socket.IO adapter).
import { db } from '../db/knex.js';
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
      await endUserActivity(userId);
    } catch (err) {
      console.error(`[presence] user ${userId}`, err);
    }
  }, env.disconnectGraceSeconds * 1000);
  timers.set(userId, t);
}

// Ends everything that costs or earns money for this account.
// Disconnect (default): a ringing call where this user is the host is left to the ring timeout.
// Admin (suspend/block): every open call ends, active ones with end_reason "admin".
// Deleted (the owner deleted the account): every open call ends, active ones as a normal hang-up.
export async function endUserActivity(userId, { admin = false, deleted = false } = {}) {
  for (const c of await openCallIdsFor(userId)) {
    if (!admin && !deleted && c.status === 'ringing' && c.caller_id !== userId) continue;
    await forceEndCall(c.id, admin ? 'admin' : 'hangup');
  }
  await dropUserFromRooms(userId, admin ? 'admin_closed' : deleted ? 'host_ended' : 'host_left');
  await cancelSearchesFor(userId);
}

// Accounts with an open call, a live room, a room seat or a match search.
async function busyUserIds() {
  const [calls, hosts, listeners, searchers] = await Promise.all([
    db('calls').whereIn('status', ['ringing', 'active']).select('caller_id', 'callee_id'),
    db('rooms').where({ status: 'live' }).pluck('host_id'),
    db('room_participants as p')
      .join('rooms as r', 'r.id', 'p.room_id')
      .where('r.status', 'live')
      .whereNull('p.left_at')
      .pluck('p.user_id'),
    db('match_searches').whereIn('status', ['searching', 'offered']).pluck('user_id'),
  ]);
  return new Set([...calls.flatMap((c) => [c.caller_id, c.callee_id]), ...hosts, ...listeners, ...searchers]);
}

export async function sweepDisconnected() {
  if (env.disconnectGraceSeconds <= 0) return;
  for (const userId of await busyUserIds()) {
    if (timers.has(userId)) continue;
    if (await isUserConnected(userId)) continue;
    onSocketDisconnected(userId);
  }
}
