// Coins added or removed by an admin: refunds (a dropped call, a payment problem) and fixing mistakes.
// Each change is a coin_adjustments row, a wallet ledger row the user sees, and an audit entry,
// all in one transaction.
import { db } from '../../db/knex.js';
import { invalidState, notFound, validation } from '../../lib/errors.js';
import { z, parse } from '../../lib/validate.js';
import { withTx } from '../../lib/tx.js';
import { iso } from '../serializers.js';
import { lockUser } from '../wallet.js';
import { notifyUser } from '../notifications.js';
import { adminUserDetail } from './serializers.js';
import { audit } from './audit.js';
import { userIdParam } from './users.js';

export const MAX_ADJUST_COINS = 100_000;

// What the user sees in the app's wallet history.
const TITLES = Object.freeze({
  refund: 'Refund',
  'correction:credit': 'Coins added by support',
  'correction:debit': 'Coins removed by support',
});

const adjustSchema = z.object({
  direction: z.enum(['credit', 'debit'], 'direction must be credit (add) or debit (remove)'),
  kind: z.enum(['refund', 'correction'], 'kind must be refund or correction').optional(),
  coins: z
    .number({ message: 'coins must be a number' })
    .int('coins must be a whole number')
    .positive('coins must be more than 0')
    .max(MAX_ADJUST_COINS, `coins can be at most ${MAX_ADJUST_COINS.toLocaleString('en-IN')} at a time`),
  reason: z
    .string({ message: 'reason is required' })
    .trim()
    .min(3, 'Write a reason (at least 3 characters)')
    .max(500, 'reason can be at most 500 characters'),
});

// POST /admin/users/:id/coins
export async function adjustCoins(ctx, idParam, body) {
  const userId = userIdParam(idParam);
  const { direction, kind = 'correction', coins, reason } = parse(adjustSchema, body);
  if (kind === 'refund' && direction !== 'credit') throw validation('A refund adds coins; use a correction to remove coins');

  const adjustment = await withTx(async (trx) => {
    const u = await lockUser(trx, userId);
    if (!u) throw notFound('User not found');
    if (u.status === 'deleted') throw invalidState('This account was deleted by its owner');
    if (direction === 'debit' && u.coin_balance < coins) {
      throw invalidState(`They have only ${u.coin_balance} coins, so ${coins} cannot be removed`);
    }
    const balance = direction === 'credit' ? u.coin_balance + coins : u.coin_balance - coins;
    const now = new Date();
    await trx('users').where({ id: userId }).update({ coin_balance: balance, updated_at: now });
    const [adjId] = await trx('coin_adjustments').insert({
      user_id: userId,
      direction,
      kind,
      coins,
      balance_after: balance,
      reason,
      admin_id: ctx.admin.id,
      created_at: now,
    });
    await trx('wallet_ledger').insert({
      user_id: userId,
      type: kind,
      direction,
      coins,
      title: TITLES[kind === 'refund' ? 'refund' : `correction:${direction}`],
      status: 'success',
      ref_type: 'adjustment',
      ref_id: adjId,
      idempotency_key: `adjust:${adjId}`,
      created_at: now,
      updated_at: now,
    });
    await audit(trx, ctx, 'coins.adjust', {
      targetType: 'user',
      targetId: userId,
      details: { direction, kind, coins, reason, before: { coinBalance: u.coin_balance }, after: { coinBalance: balance } },
    });
    return { id: adjId, direction, kind, coins, balanceAfter: balance, reason, createdAt: iso(now) };
  });

  if (direction === 'credit') {
    await notifyUser(userId, {
      title: kind === 'refund' ? 'Refund received' : 'Coins added',
      body: `${coins} coins were added to your wallet.`,
      data: { type: 'wallet.credit', coins: String(coins) },
    });
  }
  return { user: adminUserDetail(await db('users').where({ id: userId }).first()), adjustment };
}

