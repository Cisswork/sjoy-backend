import { db } from '../db/knex.js';
import { toId } from '../lib/ids.js';
import { emitToAllExcept } from './realtime.js';

// Everyone connected hears "host.availability" when a host turns online, busy or offline, so
// the host list can update without a reload. Accounts blocked either way are left out.
async function announceAvailability(userId, availability) {
  const [blocked, blockers] = await Promise.all([
    db('blocks').where({ blocker_id: userId }).pluck('blocked_id'),
    db('blocks').where({ blocked_id: userId }).pluck('blocker_id'),
  ]);
  emitToAllExcept([...new Set([...blocked, ...blockers])], 'host.availability', {
    hostId: toId('usr', userId),
    availability,
  });
}

// Sent only once the change is saved: after the transaction commits, never on a rollback.
function announceAfterCommit(trx, userId, availability) {
  const send = () =>
    announceAvailability(userId, availability).catch((err) => console.error('[availability] announce failed', err));
  if (trx?.isTransaction && trx.executionPromise) trx.executionPromise.then(send, () => {});
  else send();
}

// A host's availability is: busy while in a ringing/active call or a live room,
// otherwise what the host chose (online/offline). Non-hosts stay offline.
export async function recomputeAvailability(trx, userId) {
  const u = await trx('users')
    .where({ id: userId })
    .first('id', 'host_verification', 'host_online_pref', 'availability');
  if (!u) return null;

  let next = 'offline';
  if (u.host_verification === 'approved') {
    const inCall = await trx('calls')
      .whereIn('status', ['ringing', 'active'])
      .andWhere((b) => b.where('caller_id', userId).orWhere('callee_id', userId))
      .first('id');
    const inRoom = inCall ? null : await trx('rooms').where({ host_id: userId, status: 'live' }).first('id');
    next = inCall || inRoom ? 'busy' : u.host_online_pref ? 'online' : 'offline';
  }
  if (next !== u.availability) {
    await trx('users').where({ id: userId }).update({ availability: next, updated_at: new Date() });
    // Only hosts ever change (non-hosts stay offline), so every change here is a host's.
    announceAfterCommit(trx, userId, next);
  }
  return next;
}
