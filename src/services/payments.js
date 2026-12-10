// Coin purchases and VIP. The app never credits coins: an order is created "pending" and
// only markOrderPaid (payment webhook, or the dev route for now) adds coins or VIP days.
import { db } from '../db/knex.js';
import { validation, notFound } from '../lib/errors.js';
import { z, parse } from '../lib/validate.js';
import { parseId, toId } from '../lib/ids.js';
import { withTx } from '../lib/tx.js';
import { pageParams, finishPage, cursorId } from '../lib/pagination.js';
import { getSettings } from './settings.js';
import { lockUser } from './wallet.js';
import { iso, isVipActive } from './serializers.js';

export function serializeOrder(o) {
  return {
    id: toId('ord', o.id),
    purpose: o.purpose,
    amountInr: o.amount_inr,
    coins: o.coins,
    status: o.status,
    provider: o.provider,
    providerPayload: {},
  };
}

export async function listPackages() {
  const rows = await db('coin_packages').where({ is_active: true }).orderBy([{ column: 'sort_order' }, { column: 'id' }]);
  return {
    items: rows.map((p) => ({ id: toId('pkg', p.id), coins: p.coins, priceInr: p.price_inr, isPopular: !!p.is_popular })),
  };
}

async function insertOrder(userId, { purpose, packageId = null, amountInr, coins, vipDays = null, ledger }) {
  const id = await withTx(async (trx) => {
    const now = new Date();
    const [orderId] = await trx('payment_orders').insert({
      user_id: userId,
      purpose,
      package_id: packageId,
      amount_inr: amountInr,
      coins,
      vip_days: vipDays,
      status: 'pending',
      provider: 'pending',
      created_at: now,
      updated_at: now,
    });
    await trx('wallet_ledger').insert({
      user_id: userId,
      type: ledger.type,
      direction: 'credit',
      coins: coins ?? 0,
      title: ledger.title,
      status: 'pending',
      ref_type: 'order',
      ref_id: orderId,
      idempotency_key: `order:${orderId}`,
      created_at: now,
      updated_at: now,
    });
    return orderId;
  });
  return serializeOrder(await db('payment_orders').where({ id }).first());
}

const orderSchema = z.object({
  purpose: z.enum(['coins', 'vip'], 'purpose must be coins or vip'),
  packageId: z.string().optional(),
});

export async function createOrder(user, body) {
  const { purpose, packageId } = parse(orderSchema, body);
  if (purpose === 'vip') return createVipOrder(user);
  const pid = packageId ? parseId('pkg', packageId) : null;
  if (!packageId) throw validation('packageId is required');
  const pkg = pid ? await db('coin_packages').where({ id: pid, is_active: true }).first() : null;
  if (!pkg) throw validation('This coin package is not available');
  return insertOrder(user.id, {
    purpose: 'coins',
    packageId: pkg.id,
    amountInr: pkg.price_inr,
    coins: pkg.coins,
    ledger: { type: 'purchase', title: `${pkg.coins} coins` },
  });
}

export async function createVipOrder(user) {
  const s = await getSettings();
  return insertOrder(user.id, {
    purpose: 'vip',
    amountInr: s.vipPriceInr,
    coins: null,
    vipDays: s.vipValidityDays,
    ledger: { type: 'vip', title: `${s.vipName} membership (${s.vipValidityDays} days)` },
  });
}

export async function getOrder(user, idParam) {
  const id = parseId('ord', idParam);
  const o = id ? await db('payment_orders').where({ id, user_id: user.id }).first() : null;
  if (!o) throw notFound('Order not found');
  return serializeOrder(o);
}

// Idempotent: a second "paid" for the same order changes nothing.
export async function markOrderPaid(orderId, { providerPaymentId = null } = {}) {
  await withTx(async (trx) => {
    const o = await trx('payment_orders').where({ id: orderId }).forUpdate().first();
    if (!o) throw notFound('Order not found');
    if (o.status === 'paid') return;
    const now = new Date();
    const u = await lockUser(trx, o.user_id);
    if (o.purpose === 'coins') {
      await trx('users').where({ id: u.id }).update({ coin_balance: u.coin_balance + o.coins, updated_at: now });
    } else {
      // Already active: the new days go on top of the current expiry.
      const base = isVipActive(u, now) ? new Date(u.vip_expires_at) : now;
      await trx('users')
        .where({ id: u.id })
        .update({ vip_expires_at: new Date(base.getTime() + o.vip_days * 86_400_000), updated_at: now });
    }
    await trx('payment_orders')
      .where({ id: o.id })
      .update({ status: 'paid', paid_at: now, provider_payment_id: providerPaymentId, updated_at: now });
    await trx('wallet_ledger').where({ idempotency_key: `order:${o.id}` }).update({ status: 'success', updated_at: now });
  });
  return serializeOrder(await db('payment_orders').where({ id: orderId }).first());
}

export async function markOrderFailed(orderId) {
  await withTx(async (trx) => {
    const o = await trx('payment_orders').where({ id: orderId }).forUpdate().first();
    if (!o) throw notFound('Order not found');
    if (o.status !== 'pending') return;
    const now = new Date();
    await trx('payment_orders').where({ id: o.id }).update({ status: 'failed', updated_at: now });
    await trx('wallet_ledger').where({ idempotency_key: `order:${o.id}` }).update({ status: 'failed', updated_at: now });
  });
  return serializeOrder(await db('payment_orders').where({ id: orderId }).first());
}

// ---------- Wallet ----------

const serializeLedger = (r) => ({
  id: toId('led', r.id),
  type: r.type,
  direction: r.direction,
  coins: r.coins,
  title: r.title,
  status: r.status,
  createdAt: iso(r.created_at),
});

export async function walletLedger(user, query) {
  const { limit, cursor } = pageParams(query, { defaultLimit: 20, maxLimit: 50 });
  const q = db('wallet_ledger').where({ user_id: user.id });
  const before = cursorId(cursor);
  if (before) q.where('id', '<', before);
  const rows = await q.orderBy('id', 'desc').limit(limit + 1);
  const page = finishPage(rows, limit, (r) => ({ id: r.id }));
  return { items: page.items.map(serializeLedger), nextCursor: page.nextCursor };
}

export async function wallet(user, query) {
  const { coin_balance: coinBalance } = await db('users').where({ id: user.id }).first('coin_balance');
  return { coinBalance, ...(await walletLedger(user, query)) };
}

// ---------- VIP ----------

export async function vipStatus(user) {
  const s = await getSettings();
  const u = await db('users').where({ id: user.id }).first('vip_expires_at');
  const active = isVipActive(u);
  return {
    name: s.vipName,
    priceInr: s.vipPriceInr,
    validityDays: s.vipValidityDays,
    benefits: s.vipBenefits,
    active,
    expiresAt: active ? iso(u.vip_expires_at) : null,
  };
}
