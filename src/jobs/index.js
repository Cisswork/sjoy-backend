// Background loop: missed-call timeout and per-minute billing. Safe to run on more than one
// server because every step re-checks the call under a row lock.
import { ringTimeoutTick, billingTick } from '../services/calls.js';

const TICK_MS = 2000;

export function startJobs() {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await ringTimeoutTick();
      await billingTick();
    } catch (err) {
      console.error('[jobs]', err);
    } finally {
      running = false;
    }
  }, TICK_MS);
  return () => clearInterval(timer);
}
