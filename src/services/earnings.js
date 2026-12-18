// Host earnings and payouts. Earnings are a separate balance from coinBalance.
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { notFound, insufficientCoins, invalidState } from '../lib/errors.js';
import { z, parse } from '../lib/validate.js';
import { toId } from '../lib/ids.js';
import { withTx } from '../lib/tx.js';
import { periodStarts } from '../lib/time.js';
import { encryptJson } from '../lib/secretBox.js';
import { pageParams, finishPage, cursorId } from '../lib/pagination.js';
import { lockUser } from './wallet.js';
import { iso } from './serializers.js';
import { notifyUser } from './notifications.js';

const EARN_TYPES = ['call_earn', 'room_entry_earn', 'gift_earn'];

async function sumSince(userId, since) {
  const row = await db('earnings_ledger')
    .where({ user_id: userId })
    .whereIn('type', EARN_TYPES)
    .andWhere('created_at', '>=', since)
    .sum({ total: 'coins' })
    .first();
  return Number(row?.total ?? 0);
}

export async function earnings(user, query) {
  const { limit, cursor } = pageParams(query, { defaultLimit: 20, maxLimit: 50 });
  const { dayStart, monthStart } = periodStarts(new Date(), env.reportingUtcOffsetMinutes);
  const q = db('earnings_ledger').where({ user_id: user.id }).whereIn('type', EARN_TYPES);
  const before = cursorId(cursor);
  if (before) q.where('id', '<', before);
  const [u, today, thisMonth, rows] = await Promise.all([
    db('users').where({ id: user.id }).first('earnings_balance'),
    sumSince(user.id, dayStart),
    sumSince(user.id, monthStart),
    q.orderBy('id', 'desc').limit(limit + 1),
  ]);
  const page = finishPage(rows, limit, (r) => ({ id: r.id }));
  return {
    earningsBalance: u.earnings_balance,
    today,
    thisMonth,
    items: page.items.map((r) => ({
      id: toId('led', r.id),
      type: r.type,
      coins: r.coins,
      title: r.title,
      createdAt: iso(r.created_at),
    })),
    nextCursor: page.nextCursor,
  };
}

// ---------- Payouts ----------

const payoutSchema = z.discriminatedUnion(
  'method',
  [
    z.object({
      coins: z.number('coins must be a number').int('coins must be a whole number').positive('coins must be more than 0'),
      method: z.literal('upi'),
      details: z.object(
        {
          vpa: z
            .string('vpa is required')
            .trim()
            .regex(/^[A-Za-z0-9._-]{2,256}@[A-Za-z]{2,64}$/, 'Enter a valid UPI ID'),
        },
        'details is required',
      ),
    }),
    z.object({
      coins: z.number('coins must be a number').int('coins must be a whole number').positive('coins must be more than 0'),
      method: z.literal('bank'),
      details: z.object(
        {
          accountName: z.string('accountName is required').trim().min(1, 'accountName is required').max(80, 'accountName is too long'),
          accountNumber: z.string('accountNumber is required').trim().regex(/^\d{9,18}$/, 'Enter a valid account number'),
          ifsc: z
            .string('ifsc is required')
            .trim()
            .toUpperCase()
            .regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Enter a valid IFSC code'),
        },
        'details is required',
      ),
    }),
  ],
  'method must be upi or bank',
);

const serializePayout = (p) => ({
  id: toId('pay', p.id),
  coins: p.coins,
  method: p.method,
  status: p.status,
  rejectReason: p.status === 'rejected' ? p.reject_reason : null,
  createdAt: iso(p.created_at),
});

// No minimum payout yet (not decided). Earnings are debited when the request is created.
export async function requestPayout(user, body) {
  const { coins, method, details } = parse(payoutSchema, body);
  const id = await withTx(async (trx) => {
    const u = await lockUser(trx, user.id);
    if (coins > u.earnings_balance) throw insufficientCoins('Payout is more than your earnings balance');
    const now = new Date();
    await trx('users').where({ id: u.id }).update({ earnings_balance: u.earnings_balance - coins, updated_at: now });
    const [payoutId] = await trx('payout_requests').insert({
      host_id: u.id,
      coins,
      method,
      details: encryptJson(details), // read with decryptJson (admin panel)
      status: 'pending',
      created_at: now,
    });
    await trx('earnings_ledger').insert({
      user_id: u.id,
      type: 'payout',
      direction: 'debit',
      coins,
      title: 'Payout request',
      ref_type: 'payout',
      ref_id: payoutId,
      idempotency_key: `payout:${payoutId}`,
      created_at: now,
      updated_at: now,
    });
    return payoutId;
  });
  return serializePayout(await db('payout_requests').where({ id }).first());
}

export async function listPayouts(user) {
  const rows = await db('payout_requests').where({ host_id: user.id }).orderBy('id', 'desc').limit(100);
  return { items: rows.map(serializePayout) };
}

// Admin: paid, or rejected (earnings are credited back). The panel also passes the bank/UPI
// reference, the rupees sent, its admin id, and inTx to write the audit row in the same transaction.
export async function settlePayout(payoutId, decision, reason = null, { reference = null, amountInr = null, adminId = null, inTx } = {}) {
  const payout = await withTx(async (trx) => {
    const p = await trx('payout_requests').where({ id: payoutId }).forUpdate().first();
    if (!p) throw notFound('Payout not found');
    if (p.status !== 'pending') throw invalidState('This payout is already settled');
    const now = new Date();
    const paid = decision === 'paid';
    await trx('payout_requests')
      .where({ id: p.id })
      .update({
        status: decision,
        reject_reason: paid ? null : reason || 'Rejected',
        reference: paid ? reference : null,
        paid_amount_inr: paid ? amountInr : null,
        processed_by: adminId,
        processed_at: now,
      });
    if (decision === 'rejected') {
      await lockUser(trx, p.host_id);
      await trx('users')
        .where({ id: p.host_id })
        .update({ earnings_balance: trx.raw('earnings_balance + ?', [p.coins]), updated_at: now });
      await trx('earnings_ledger').insert({
        user_id: p.host_id,
        type: 'payout_reversal',
        direction: 'credit',
        coins: p.coins,
        title: 'Payout rejected',
        ref_type: 'payout',
        ref_id: p.id,
        idempotency_key: `payout:${p.id}:reversal`,
        created_at: now,
        updated_at: now,
      });
    }
    if (inTx) await inTx(trx, p);
    return p;
  });
  await notifyUser(payout.host_id, {
    title: decision === 'paid' ? 'Payout sent' : 'Payout rejected',
    body: decision === 'paid' ? `Your payout of ${payout.coins} coins was paid.` : 'Your payout request was rejected.',
    data: { type: decision === 'paid' ? 'payout.paid' : 'payout.rejected', payoutId: toId('pay', payout.id) },
  });
  return serializePayout(await db('payout_requests').where({ id: payoutId }).first());
}
