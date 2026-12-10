export async function isBlockedEitherWay(q, a, b) {
  const row = await q('blocks')
    .where((w) => w.where({ blocker_id: a, blocked_id: b }).orWhere({ blocker_id: b, blocked_id: a }))
    .first('blocker_id');
  return !!row;
}
