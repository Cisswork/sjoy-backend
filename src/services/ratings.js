// Call ratings: the caller rates the host once per call, 1 to 5 stars, after a call of at least
// ratingMinCallSeconds. The host's average (users.rating_sum / rating_count) is kept up to date
// here; the popularity score (jobs/ranking.js) uses the last 30 days.
import { db } from '../db/knex.js';
import { notFound, invalidState, alreadyRated, callTooShort } from '../lib/errors.js';
import { z, parse } from '../lib/validate.js';
import { parseId } from '../lib/ids.js';
import { withTx } from '../lib/tx.js';
import { getSettings } from './settings.js';
import { ratingOf } from './serializers.js';

const ratingSchema = z.object({
  stars: z.number('stars must be a number from 1 to 5').int('stars must be a whole number').min(1, 'stars must be 1 to 5').max(5, 'stars must be 1 to 5'),
  comment: z.string('comment must be text').trim().max(300, 'comment can be at most 300 characters').optional(),
});

// POST /calls/:id/rating
export async function rateCall(user, idParam, body) {
  const callId = parseId('call', idParam);
  if (!callId) throw notFound('Call not found');
  const { stars, comment } = parse(ratingSchema, body);
  const { ratingMinCallSeconds } = await getSettings();
  const hostId = await withTx(async (trx) => {
    const c = await trx('calls').where({ id: callId }).forUpdate().first();
    // Only the caller rates; for anyone else (the host included) the call does not exist here.
    if (!c || c.caller_id !== user.id) throw notFound('Call not found');
    if (['ringing', 'active'].includes(c.status)) throw invalidState('Rate the call after it ends');
    const seconds = c.started_at && c.ended_at ? (new Date(c.ended_at) - new Date(c.started_at)) / 1000 : 0;
    if (seconds < ratingMinCallSeconds) throw callTooShort(ratingMinCallSeconds);
    if (await trx('call_ratings').where({ call_id: c.id }).first('id')) throw alreadyRated();
    try {
      await trx('call_ratings').insert({ call_id: c.id, rater_id: user.id, host_id: c.callee_id, stars, comment: comment || null, created_at: new Date() });
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw alreadyRated();
      throw err;
    }
    await trx('users')
      .where({ id: c.callee_id })
      .update({ rating_sum: trx.raw('rating_sum + ?', [stars]), rating_count: trx.raw('rating_count + 1') });
    return c.callee_id;
  });
  const host = await db('users').where({ id: hostId }).first('rating_sum', 'rating_count');
  return { ok: true, stars, comment: comment || null, hostRating: ratingOf(host), hostRatingCount: host.rating_count };
}
