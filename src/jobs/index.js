// Background loops. Billing and ring timeout re-check every call under a row lock.
// The presence sweep relies on this process's sockets, so run one API server
// (or add a shared Socket.IO adapter first).
import { ringTimeoutTick, billingTick } from '../services/calls.js';
import { sweepDisconnected } from '../services/presence.js';
import { closeEmptyRooms } from '../services/rooms.js';
import { cleanupTick } from '../services/auth.js';
import { adminCleanupTick } from '../services/admin/auth.js';
import { eraseDeletedAccounts } from '../services/accountErase.js';
import { expirePendingOrders, syncRazorpayOrders } from '../services/payments.js';
import { cleanupDevices } from '../services/push.js';
import { cleanupNotifications } from '../services/notifications.js';
import { refreshLegalVersions } from '../services/legal.js';
import { resumeBroadcasts } from '../services/admin/broadcasts.js';
import { recomputeRanking } from '../services/ranking.js';

const TICK_MS = 2000;
const SWEEP_MS = 15_000;
const ROOMS_MS = 60_000;
const PAYMENTS_MS = 5 * 60_000;
const RANKING_MS = 15 * 60_000;
const CLEANUP_MS = 60 * 60 * 1000;

// Runs fn every ms; skips a run while the previous one is still going.
function every(ms, name, fn) {
  let running = false;
  return setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await fn();
    } catch (err) {
      console.error(`[jobs:${name}]`, err);
    } finally {
      running = false;
    }
  }, ms);
}

export function startJobs() {
  const timers = [
    every(TICK_MS, 'calls', async () => {
      await ringTimeoutTick();
      await billingTick();
    }),
    every(SWEEP_MS, 'presence', sweepDisconnected),
    every(ROOMS_MS, 'rooms', () => closeEmptyRooms()),
    // In case the pages were saved through another process.
    every(ROOMS_MS, 'legal', refreshLegalVersions),
    // Admin notifications to a group that stopped (restart or error) carry on.
    every(ROOMS_MS, 'broadcasts', resumeBroadcasts),
    every(PAYMENTS_MS, 'payments', () => syncRazorpayOrders()),
    // Host popularity score (Popular / For you order) and every account's level.
    every(RANKING_MS, 'ranking', () => recomputeRanking()),
    every(CLEANUP_MS, 'cleanup', async () => {
      await cleanupTick();
      await adminCleanupTick();
      await eraseDeletedAccounts();
      await expirePendingOrders();
      await cleanupDevices();
      await cleanupNotifications();
    }),
  ];
  // Once soon after start too, so a deploy does not wait 15 minutes for scores and levels.
  const first = setTimeout(() => recomputeRanking().catch((err) => console.error('[jobs:ranking]', err)), 10_000);
  return () => {
    clearTimeout(first);
    timers.forEach(clearInterval);
  };
}
