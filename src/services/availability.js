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
  }
  return next;
}
