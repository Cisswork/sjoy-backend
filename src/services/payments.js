// Coin purchases and VIP. The app never credits coins: an order is created "pending" and
// only markOrderPaid adds coins or VIP days. It runs when Razorpay confirms a captured payment of
// the right amount (webhook, the app's confirm call, or the sync job), or from the dev route.
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { validation, notFound, invalidState, paymentProviderError } from '../lib/errors.js';
import { z, parse } from '../lib/validate.js';
import { parseId, toId } from '../lib/ids.js';
import { withTx } from '../lib/tx.js';
import { pageParams, finishPage, cursorId } from '../lib/pagination.js';
import { getSettings } from './settings.js';
import { lockUser } from './wallet.js';
import { iso, isVipActive } from './serializers.js';
import { notifyUser } from './notifications.js';
import { createRazorpayOrder, fetchOrderPayments, fetchPayment, capturePayment, checkoutSignatureOk } from './razorpay.js';

// Shown at the top of Razorpay Checkout.
const CHECKOUT_NAME = 'SJoy';

// providerPayload: what the app passes to Razorpay Checkout while the order can still be paid;
// {} otherwise (paid, failed, or no Razorpay keys on this server).
export function serializeOrder(o, providerPayload = {}) {
  return {
    id: toId('ord', o.id),
    purpose: o.purpose,
    packageId: toId('pkg', o.package_id),
    amountInr: o.amount_inr,
    coins: o.coins,
    vipDays: o.vip_days ?? null,
    status: o.status,
    provider: o.provider,
    providerPayload,
    createdAt: iso(o.created_at),
    paidAt: iso(o.paid_at),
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
  return startCheckout(id);
}

const describeOrder = (o, settings) => (o.purpose === 'coins' ? `${o.coins} coins` : `${settings.vipName} ${o.vip_days} days`);
const orderNotes = (o) => ({ sjoyOrderId: toId('ord', o.id), purpose: o.purpose, userId: toId('usr', o.user_id) });

// Creates the Razorpay order for a new order. If Razorpay cannot be reached the order fails at
// once (nothing was paid) and the app gets PAYMENT_PROVIDER_ERROR.
async function startCheckout(id) {
  if (env.razorpay) {
    const o = await db('payment_orders').where({ id }).first();
    try {
      const rz = await createRazorpayOrder({
        amountPaise: o.amount_inr * 100,
        receipt: toId('ord', o.id),
        notes: { ...orderNotes(o), description: describeOrder(o, await getSettings()) },
      });
      await db('payment_orders').where({ id }).update({ provider: 'razorpay', provider_order_id: rz.id, updated_at: new Date() });
    } catch (err) {
      console.error(`[payments] Razorpay order for ord_${id} failed: ${err.message}`);
      await markOrderFailed(id);
      throw paymentProviderError();
    }
  }
  return orderView(await db('payment_orders').where({ id }).first());
}

async function checkoutPayload(o) {
  const [u, settings] = await Promise.all([db('users').where({ id: o.user_id }).first('dial_code', 'phone'), getSettings()]);
  return {
    razorpayKeyId: env.razorpay.keyId,
    razorpayOrderId: o.provider_order_id,
    amountPaise: o.amount_inr * 100,
    currency: 'INR',
    name: CHECKOUT_NAME,
    description: describeOrder(o, settings),
    prefill: { contact: u?.phone ? `+${u.dial_code}${u.phone}` : '', email: '' },
    notes: orderNotes(o),
  };
}

async function orderView(o) {
  const payable = o.status === 'pending' && o.provider === 'razorpay' && o.provider_order_id && env.razorpay;
  return serializeOrder(o, payable ? await checkoutPayload(o) : {});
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

async function ownOrder(user, idParam) {
  const id = parseId('ord', idParam);
  const o = id ? await db('payment_orders').where({ id, user_id: user.id }).first() : null;
  if (!o) throw notFound('Order not found');
  return o;
}

export async function getOrder(user, idParam) {
  return orderView(await ownOrder(user, idParam));
}

// ---------- Razorpay ----------

// Pays the order when this Razorpay payment belongs to it, has the right amount and is captured.
// An authorized payment is captured first, so it also works when the Razorpay account does not
// capture on its own. Returns true when the order is paid.
async function settlePayment(o, p) {
  const amountPaise = o.amount_inr * 100;
  if (!p?.id || p.order_id !== o.provider_order_id || p.currency !== 'INR' || Number(p.amount) !== amountPaise) {
    if (p?.id) console.warn(`[payments] ord_${o.id}: payment ${p.id} does not match (${p.order_id}, ${p.amount} ${p.currency})`);
    return false;
  }
  let status = p.status;
  if (status === 'authorized') {
    try {
      status = (await capturePayment(p.id, amountPaise)).status;
    } catch (err) {
      // Razorpay may have captured it on its own in the meantime.
      status = (await fetchPayment(p.id).catch(() => ({}))).status;
      if (status !== 'captured') console.warn(`[payments] capture ${p.id} for ord_${o.id}: ${err.message}`);
    }
  }
  if (status !== 'captured') return false;
  await markOrderPaid(o.id, { providerPaymentId: p.id });
  return true;
}

// Asks Razorpay whether any payment of this order went through.
async function syncOrder(o) {
  for (const p of await fetchOrderPayments(o.provider_order_id)) {
    if (['captured', 'authorized'].includes(p.status) && (await settlePayment(o, p))) return true;
  }
  return false;
}

const confirmSchema = z.object({
  razorpay_order_id: z.string('razorpay_order_id is required').min(1, 'razorpay_order_id is required'),
  razorpay_payment_id: z.string('razorpay_payment_id is required').min(1, 'razorpay_payment_id is required'),
  razorpay_signature: z.string('razorpay_signature is required').min(1, 'razorpay_signature is required'),
});

// The app sends what Checkout returned on success. The signature proves it came from Razorpay;
// the order turns paid only once Razorpay itself says the payment was captured. If Razorpay cannot
// be asked right now, the order stays pending and the webhook or the sync job finishes it.
export async function confirmOrder(user, idParam, body) {
  const o = await ownOrder(user, idParam);
  const { razorpay_order_id: rzOrderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = parse(confirmSchema, body);
  if (o.status === 'paid') return orderView(o);
  if (o.provider !== 'razorpay' || !env.razorpay) throw invalidState('This order is not paid through Razorpay');
  if (rzOrderId !== o.provider_order_id) throw validation('razorpay_order_id does not belong to this order');
  if (!checkoutSignatureOk(rzOrderId, paymentId, signature)) throw validation('The payment signature is not valid');
  try {
    await settlePayment(o, await fetchPayment(paymentId));
  } catch (err) {
    console.error(`[payments] confirm ord_${o.id}: ${err.message}`);
  }
  return orderView(await db('payment_orders').where({ id: o.id }).first());
}

const PAID_EVENTS = new Set(['payment.captured', 'payment.authorized', 'order.paid']);

// POST /webhooks/razorpay, after the signature check. Razorpay retries until it gets a 2xx, so an
// event that is not ours or needs nothing (payment.failed: the user can still retry in the same
// Checkout) just answers ok.
export async function handleRazorpayEvent(event) {
  const payment = event?.payload?.payment?.entity;
  if (!PAID_EVENTS.has(event?.event) || !payment?.order_id) return { ok: true };
  const o = await db('payment_orders').where({ provider: 'razorpay', provider_order_id: payment.order_id }).first();
  if (o && o.status !== 'paid') await settlePayment(o, payment);
  return { ok: true };
}

const SYNC_WINDOW_MINUTES = 30;
const SYNC_BATCH = 100;

// Safety net for a missed or late webhook, every 5 minutes: asks Razorpay about orders from the
// last 30 minutes that are not paid. Cancelled ones too, because a user may close Checkout after
// paying. Returns how many turned paid.
export async function syncRazorpayOrders(now = new Date()) {
  if (!env.razorpay) return 0;
  const rows = await db('payment_orders')
    .where({ provider: 'razorpay' })
    .whereIn('status', ['pending', 'failed'])
    .whereBetween('created_at', [new Date(now.getTime() - SYNC_WINDOW_MINUTES * 60_000), new Date(now.getTime() - 60_000)])
    .orderBy('id')
    .limit(SYNC_BATCH);
  let paid = 0;
  for (const o of rows) {
    try {
      if (await syncOrder(o)) paid += 1;
    } catch (err) {
      console.error(`[payments] sync ord_${o.id}: ${err.message}`);
    }
  }
  return paid;
}

// Idempotent: a second "paid" for the same order changes nothing. A failed order (cancelled,
// expired) can still turn paid: money that really arrived late is never lost.
export async function markOrderPaid(orderId, { providerPaymentId = null } = {}) {
  const paid = await withTx(async (trx) => {
    const o = await trx('payment_orders').where({ id: orderId }).forUpdate().first();
    if (!o) throw notFound('Order not found');
    if (o.status === 'paid') return null;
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
    return o;
  });
  if (paid) await pushPaid(paid);
  return serializeOrder(await db('payment_orders').where({ id: orderId }).first());
}

// The payment may be confirmed while the app is closed, so tell the user.
async function pushPaid(o) {
  const orderId = toId('ord', o.id);
  if (o.purpose === 'coins') {
    await notifyUser(o.user_id, {
      title: 'Coins added',
      body: `${o.coins} coins were added to your wallet.`,
      data: { type: 'wallet.credit', coins: String(o.coins), orderId },
    });
    return;
  }
  const [s, u] = await Promise.all([getSettings(), db('users').where({ id: o.user_id }).first('vip_expires_at')]);
  await notifyUser(o.user_id, {
    title: `${s.vipName} activated`,
    body: `Your ${s.vipName} membership is active.`,
    data: { type: 'vip', vipExpiresAt: iso(u?.vip_expires_at), orderId },
  });
}

// Only a pending order fails; paid and failed orders stay as they are.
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

// The user closed the payment screen. If the payment still goes through, markOrderPaid adds the
// coins anyway.
export async function cancelOrder(user, idParam) {
  const o = await ownOrder(user, idParam);
  if (o.status === 'paid') throw invalidState('This order is already paid');
  return markOrderFailed(o.id);
}

// An order nobody paid for fails after this long, so it stops showing as pending.
export const PENDING_ORDER_HOURS = 24;
const EXPIRE_BATCH = 500;

// Run by the hourly job. Returns how many orders it failed. A Razorpay order is checked with
// Razorpay once more first; if Razorpay cannot be asked, it waits for the next run.
export async function expirePendingOrders(now = new Date()) {
  const cutoff = new Date(now.getTime() - PENDING_ORDER_HOURS * 3_600_000);
  let expired = 0;
  let lastId = 0;
  for (;;) {
    const rows = await db('payment_orders')
      .where({ status: 'pending' })
      .where('created_at', '<=', cutoff)
      .where('id', '>', lastId)
      .orderBy('id')
      .limit(EXPIRE_BATCH);
    for (const o of rows) {
      lastId = o.id;
      if (o.provider === 'razorpay' && env.razorpay) {
        try {
          if (await syncOrder(o)) continue;
        } catch (err) {
          console.error(`[payments] expiry check ord_${o.id}: ${err.message}`);
          continue;
        }
      }
      await markOrderFailed(o.id);
      expired += 1;
    }
    if (rows.length < EXPIRE_BATCH) return expired;
  }
}

// ---------- Wallet ----------

// Purchase and VIP rows link to their order (to poll it again, e.g. after the app restarted) and
// carry the rupees paid, because a VIP row moves 0 coins.
const serializeLedger = (r, amounts) => {
  const order = r.ref_type === 'order';
  return {
    id: toId('led', r.id),
    type: r.type,
    direction: r.direction,
    coins: r.coins,
    title: r.title,
    status: r.status,
    orderId: order ? toId('ord', r.ref_id) : null,
    amountInr: order ? (amounts.get(Number(r.ref_id)) ?? null) : null,
    createdAt: iso(r.created_at),
  };
};

async function orderAmounts(rows) {
  const ids = rows.filter((r) => r.ref_type === 'order').map((r) => r.ref_id);
  if (!ids.length) return new Map();
  const orders = await db('payment_orders').whereIn('id', ids).select('id', 'amount_inr');
  return new Map(orders.map((o) => [Number(o.id), o.amount_inr]));
}

export async function walletLedger(user, query) {
  const { limit, cursor } = pageParams(query, { defaultLimit: 20, maxLimit: 50 });
  const q = db('wallet_ledger').where({ user_id: user.id });
  const before = cursorId(cursor);
  if (before) q.where('id', '<', before);
  const rows = await q.orderBy('id', 'desc').limit(limit + 1);
  const page = finishPage(rows, limit, (r) => ({ id: r.id }));
  const amounts = await orderAmounts(page.items);
  return { items: page.items.map((r) => serializeLedger(r, amounts)), nextCursor: page.nextCursor };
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
