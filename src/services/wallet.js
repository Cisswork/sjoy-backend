// Coin and earnings movements. Always called inside a transaction.
// The user row is locked (SELECT ... FOR UPDATE) before its balance changes.
import { env } from '../config/env.js';
import { insufficientCoins, notFound } from '../lib/errors.js';
import { splitShare } from './settings.js';

export const lockUser = (trx, id) => trx('users').where({ id }).forUpdate().first();

export async function debitCoins(trx, userId, coins, { type, title, refType, refId, key }) {
  const u = await lockUser(trx, userId);
  if (!u) throw notFound('Account not found');
  if (u.coin_balance < coins) throw insufficientCoins();
  const now = new Date();
  const balance = u.coin_balance - coins;
  await trx('users').where({ id: userId }).update({ coin_balance: balance, updated_at: now });
  await trx('wallet_ledger').insert({
    user_id: userId,
    type,
    direction: 'debit',
    coins,
    title,
    status: 'success',
    ref_type: refType,
    ref_id: refId,
    idempotency_key: key,
    created_at: now,
    updated_at: now,
  });
  return balance;
}

export async function creditEarnings(trx, hostId, coins, { type, title, refType, refId, key }) {
  if (coins <= 0) return;
  const now = new Date();
  await trx('users')
    .where({ id: hostId })
    .update({ earnings_balance: trx.raw('earnings_balance + ?', [coins]), updated_at: now });
  await trx('earnings_ledger').insert({
    user_id: hostId,
    type,
    direction: 'credit',
    coins,
    title,
    ref_type: refType,
    ref_id: refId,
    idempotency_key: key,
    created_at: now,
    updated_at: now,
  });
}

const callTitle = (type) => (type === 'video' ? 'Video call' : 'Voice call');

// Charges minute `minuteIndex` of a call. The caller's wallet and the host's earnings each get
// one ledger row per call that grows each minute; call_charges keeps one immutable row per minute.
// Returns { ok: false } when the caller cannot pay this minute.
export async function chargeCallMinute(trx, call, minuteIndex, now = new Date()) {
  const caller = await lockUser(trx, call.caller_id);
  const rate = call.rate_per_minute;
  if (!caller || caller.coin_balance < rate) return { ok: false, balance: caller?.coin_balance ?? 0 };

  const { host, platform } = splitShare(rate, call.host_share_percent);
  await trx('call_charges').insert({
    call_id: call.id,
    minute_index: minuteIndex,
    coins: rate,
    host_coins: host,
    platform_coins: platform,
    created_at: now,
  });

  const balance = caller.coin_balance - rate;
  await trx('users').where({ id: caller.id }).update({ coin_balance: balance, updated_at: now });
  await trx('wallet_ledger')
    .insert({
      user_id: caller.id,
      type: 'call_charge',
      direction: 'debit',
      coins: rate,
      title: callTitle(call.type),
      status: 'success',
      ref_type: 'call',
      ref_id: call.id,
      idempotency_key: `call:${call.id}:charge`,
      created_at: now,
      updated_at: now,
    })
    .onConflict('idempotency_key')
    .merge({ coins: trx.raw('coins + ?', [rate]), updated_at: now });

  if (host > 0) {
    await trx('users')
      .where({ id: call.callee_id })
      .update({ earnings_balance: trx.raw('earnings_balance + ?', [host]), updated_at: now });
    await trx('earnings_ledger')
      .insert({
        user_id: call.callee_id,
        type: 'call_earn',
        direction: 'credit',
        coins: host,
        title: callTitle(call.type),
        ref_type: 'call',
        ref_id: call.id,
        idempotency_key: `call:${call.id}:earn`,
        created_at: now,
        updated_at: now,
      })
      .onConflict('idempotency_key')
      .merge({ coins: trx.raw('coins + ?', [host]), updated_at: now });
  }

  const startedAt = new Date(call.started_at ?? now);
  await trx('calls')
    .where({ id: call.id })
    .update({
      minutes_charged: minuteIndex,
      coins_charged: trx.raw('coins_charged + ?', [rate]),
      host_earned: trx.raw('host_earned + ?', [host]),
      platform_earned: trx.raw('platform_earned + ?', [platform]),
      next_charge_at: new Date(startedAt.getTime() + minuteIndex * env.billingIntervalSeconds * 1000),
    });

  return { ok: true, balance };
}
