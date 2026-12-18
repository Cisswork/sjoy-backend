// Razorpay flow against a running dev server and a local stand-in for the Razorpay API.
// Start the server with test values first, e.g. (PowerShell):
//   $env:RAZORPAY_KEY_ID='rzp_test_mock123'; $env:RAZORPAY_KEY_SECRET='mock-key-secret'
//   $env:RAZORPAY_WEBHOOK_SECRET='mock-webhook-secret'; $env:RAZORPAY_API_BASE='http://127.0.0.1:3198'; npm start
// then run this with the same RAZORPAY_* values: npm run smoke:razorpay
// It starts the stand-in itself on the RAZORPAY_API_BASE port. Never run against production.
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env'), quiet: true });

const BASE = process.env.SMOKE_BASE_URL ?? `http://localhost:${process.env.PORT ?? 3115}`;
const DEV_KEY = process.env.DEV_ROUTES_KEY;
const OTP = process.env.OTP_DEV_CODE;
const KEY_ID = process.env.RAZORPAY_KEY_ID;
const KEY_SECRET = process.env.RAZORPAY_KEY_SECRET;
const WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET;
const MOCK = new URL(process.env.RAZORPAY_API_BASE ?? 'http://127.0.0.1:3198');
if (!KEY_ID?.startsWith('rzp_test_') || !KEY_SECRET || !WEBHOOK_SECRET || !['127.0.0.1', 'localhost'].includes(MOCK.hostname)) {
  console.error('Set RAZORPAY_KEY_ID (rzp_test_...), RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET and a local RAZORPAY_API_BASE, as on the server.');
  process.exit(1);
}

let passed = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  }
}
const section = (s) => console.log(`\n# ${s}`);
const code = (r) => r.body?.error?.code;
const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');

async function send(method, p, { token, body, raw, headers = {}, dev } = {}) {
  const h = { ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  if (dev) h['x-dev-key'] = DEV_KEY;
  let payload = raw;
  if (body !== undefined) payload = JSON.stringify(body);
  if (payload !== undefined) h['content-type'] = 'application/json';
  const res = await fetch(`${BASE}/v1${p}`, { method, headers: h, body: payload });
  const text = await res.text();
  let json = text;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, body: json };
}
const api = (method, p, opts) => send(method, p, opts);

async function login() {
  const p = { countryIso: 'IN', dialCode: '91', phone: `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}` };
  await api('POST', '/auth/otp/send', { body: p });
  const v = await api('POST', '/auth/otp/verify', { body: { ...p, code: OTP, acceptTerms: true } });
  if (v.status !== 200) throw new Error(`login failed ${JSON.stringify(v.body)}`);
  return { token: v.body.accessToken, id: v.body.account.id, phone: p.phone };
}

// ---------- The Razorpay stand-in ----------

const state = { orders: new Map(), payments: new Map(), requests: [], failCreate: false, seq: 0 };
const AUTH = `Basic ${Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString('base64')}`;

const mock = http.createServer(async (req, res) => {
  let raw = '';
  for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : null;
  state.requests.push({ method: req.method, url: req.url, body });
  const reply = (status, data) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  const fail = (status, description) => reply(status, { error: { code: 'BAD_REQUEST_ERROR', description } });
  if (req.headers.authorization !== AUTH) return fail(401, 'Authentication failed');
  let m;
  if (req.method === 'POST' && req.url === '/v1/orders') {
    if (state.failCreate) return fail(500, 'Mock outage');
    const o = { id: `order_mock${++state.seq}`, entity: 'order', amount: body.amount, currency: body.currency, receipt: body.receipt, notes: body.notes, status: 'created' };
    state.orders.set(o.id, o);
    return reply(200, o);
  }
  if (req.method === 'GET' && (m = req.url.match(/^\/v1\/orders\/([^/]+)\/payments$/))) {
    const items = [...state.payments.values()].filter((p) => p.order_id === m[1]);
    return reply(200, { entity: 'collection', count: items.length, items });
  }
  if (req.method === 'GET' && (m = req.url.match(/^\/v1\/payments\/([^/]+)$/))) {
    const p = state.payments.get(m[1]);
    return p ? reply(200, p) : fail(400, 'The id provided does not exist');
  }
  if (req.method === 'POST' && (m = req.url.match(/^\/v1\/payments\/([^/]+)\/capture$/))) {
    const p = state.payments.get(m[1]);
    if (!p) return fail(400, 'The id provided does not exist');
    if (p.status !== 'authorized') return fail(400, 'This payment has already been captured');
    if (body.amount !== p.amount || body.currency !== p.currency) return fail(400, 'Capture amount must be equal to the amount authorized');
    Object.assign(p, { status: 'captured', captured: true });
    return reply(200, p);
  }
  return fail(404, 'Not found');
});

// A payment for a Razorpay order, as Razorpay would hold it.
function pay(razorpayOrderId, { status = 'captured', amount } = {}) {
  const o = state.orders.get(razorpayOrderId);
  const p = { id: `pay_mock${++state.seq}`, entity: 'payment', order_id: razorpayOrderId, amount: amount ?? o.amount, currency: 'INR', status, captured: status === 'captured', method: 'upi' };
  state.payments.set(p.id, p);
  return p;
}

// Sends a webhook signed over the exact bytes sent (pretty-printed on purpose).
function webhook(event, payment, { signature, extra = {} } = {}) {
  const raw = JSON.stringify({ entity: 'event', account_id: 'acc_mock', event, contains: ['payment'], payload: { payment: { entity: payment }, ...extra }, created_at: 1 }, null, 2);
  return send('POST', '/webhooks/razorpay', { raw, headers: { 'x-razorpay-signature': signature ?? hmac(WEBHOOK_SECRET, raw) } });
}

const confirm = (u, order, paymentId, signature) =>
  api('POST', `/payments/orders/${order.id}/confirm`, {
    token: u.token,
    body: {
      razorpay_order_id: order.providerPayload.razorpayOrderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature ?? hmac(KEY_SECRET, `${order.providerPayload.razorpayOrderId}|${paymentId}`),
    },
  });

const balance = async (u) => (await api('GET', '/wallet', { token: u.token })).body.coinBalance;
const orderOf = async (u, o) => (await api('GET', `/payments/orders/${o.id}`, { token: u.token })).body;
const inMin = (m) => new Date(Date.now() + m * 60_000).toISOString();

async function main() {
  await new Promise((resolve) => mock.listen(Number(MOCK.port), MOCK.hostname, resolve));
  const pkgs = (await api('GET', '/coin-packages', { token: (await login()).token })).body.items;
  const pkg = pkgs[0];

  section('Order with Razorpay Checkout details');
  const U = await login();
  const o1 = (await api('POST', '/payments/orders', { token: U.token, body: { purpose: 'coins', packageId: pkg.id } })).body;
  const pl = o1.providerPayload ?? {};
  check('order is pending with provider razorpay', o1.status === 'pending' && o1.provider === 'razorpay', o1);
  check('payload has key id and Razorpay order id', pl.razorpayKeyId === KEY_ID && /^order_mock\d+$/.test(pl.razorpayOrderId), pl);
  check('amount in paise from the server price', pl.amountPaise === pkg.priceInr * 100 && pl.currency === 'INR', pl);
  check('name, description, prefill, notes', pl.name === 'SJoy' && pl.description === `${pkg.coins} coins` && pl.prefill?.contact === `+91${U.phone}` && pl.notes?.sjoyOrderId === o1.id && pl.notes?.userId === U.id && pl.notes?.purpose === 'coins', pl);
  check('no secret in the response', !JSON.stringify(o1).includes(KEY_SECRET) && !JSON.stringify(o1).includes(WEBHOOK_SECRET));
  const created = state.requests.find((r) => r.method === 'POST' && r.url === '/v1/orders' && r.body?.receipt === o1.id);
  check('Razorpay got amount, INR, receipt and notes', created?.body.amount === pkg.priceInr * 100 && created.body.currency === 'INR' && created.body.notes?.sjoyOrderId === o1.id, created?.body);
  check('GET order shows the same payload while pending', (await orderOf(U, o1)).providerPayload?.razorpayOrderId === pl.razorpayOrderId);

  section('Confirm (Checkout success)');
  const before = await balance(U);
  const p1 = pay(pl.razorpayOrderId, { status: 'created' });
  check('bad signature -> 400', code(await confirm(U, o1, p1.id, 'deadbeef')) === 'VALIDATION');
  check('signature of another payment -> 400', code(await confirm(U, o1, p1.id, hmac(KEY_SECRET, `${pl.razorpayOrderId}|pay_other`))) === 'VALIDATION');
  const wrongOrder = await api('POST', `/payments/orders/${o1.id}/confirm`, { token: U.token, body: { razorpay_order_id: 'order_x', razorpay_payment_id: p1.id, razorpay_signature: 'x' } });
  check('Razorpay order id of another order -> 400', code(wrongOrder) === 'VALIDATION', wrongOrder.body);
  check('missing fields -> 400', code(await api('POST', `/payments/orders/${o1.id}/confirm`, { token: U.token, body: {} })) === 'VALIDATION');
  const notYet = await confirm(U, o1, p1.id);
  check('payment not captured yet -> still pending, no coins', notYet.status === 200 && notYet.body.status === 'pending' && (await balance(U)) === before, notYet.body);
  Object.assign(p1, { status: 'captured', captured: true });
  const done = await confirm(U, o1, p1.id);
  check('captured -> paid in the confirm response', done.body.status === 'paid' && !!done.body.paidAt, done.body);
  check('coins added once', (await balance(U)) === before + pkg.coins);
  check('payload empty once paid', JSON.stringify(done.body.providerPayload) === '{}');
  check('confirm again -> paid, no double credit', (await confirm(U, o1, p1.id)).body.status === 'paid' && (await balance(U)) === before + pkg.coins);
  const ledger = (await api('GET', '/wallet', { token: U.token })).body.items.find((i) => i.orderId === o1.id);
  check('wallet row success', ledger?.status === 'success' && ledger.coins === pkg.coins, ledger);
  check('another user cannot confirm it', code(await confirm({ token: (await login()).token }, o1, p1.id)) === 'NOT_FOUND');

  section('Webhook');
  const o2 = (await api('POST', '/payments/orders', { token: U.token, body: { purpose: 'coins', packageId: pkg.id } })).body;
  const rz2 = o2.providerPayload.razorpayOrderId;
  const p2 = pay(rz2);
  const b2 = await balance(U);
  check('bad signature -> 400', (await webhook('payment.captured', p2, { signature: 'deadbeef' })).status === 400);
  check('no signature -> 400', (await send('POST', '/webhooks/razorpay', { body: { event: 'payment.captured' } })).status === 400);
  const wrongAmount = await webhook('payment.captured', { ...p2, amount: p2.amount - 100 });
  check('wrong amount -> 200 but not paid', wrongAmount.status === 200 && (await orderOf(U, o2)).status === 'pending');
  check('payment.failed -> 200, stays pending (user may retry)', (await webhook('payment.failed', { ...p2, status: 'failed' })).status === 200 && (await orderOf(U, o2)).status === 'pending');
  const wh = await webhook('payment.captured', p2);
  check('payment.captured -> 200, order paid', wh.status === 200 && wh.body.ok === true && (await orderOf(U, o2)).status === 'paid', wh.body);
  check('coins added', (await balance(U)) === b2 + pkg.coins);
  check('same webhook again -> no double credit', (await webhook('payment.captured', p2)).status === 200 && (await balance(U)) === b2 + pkg.coins);
  check('unknown Razorpay order -> 200, ignored', (await webhook('payment.captured', { ...p2, id: 'pay_x', order_id: 'order_unknown' })).status === 200);

  const V = await login();
  const vo = (await api('POST', '/vip/orders', { token: V.token })).body;
  check('VIP order: razorpay payload, days in description', vo.provider === 'razorpay' && vo.purpose === 'vip' && vo.providerPayload.amountPaise === vo.amountInr * 100 && vo.providerPayload.description.endsWith(`${vo.vipDays} days`), vo);
  const vp = pay(vo.providerPayload.razorpayOrderId);
  const op = await webhook('order.paid', vp, { extra: { order: { entity: { ...state.orders.get(vo.providerPayload.razorpayOrderId), status: 'paid' } } } });
  check('order.paid -> VIP active', op.status === 200 && (await api('GET', '/vip', { token: V.token })).body.active === true);

  const o3 = (await api('POST', '/payments/orders', { token: V.token, body: { purpose: 'coins', packageId: pkg.id } })).body;
  const p3 = pay(o3.providerPayload.razorpayOrderId, { status: 'authorized' });
  const auth = await webhook('payment.authorized', p3);
  check('payment.authorized -> server captures it -> paid', auth.status === 200 && p3.status === 'captured' && (await orderOf(V, o3)).status === 'paid');

  section('Missed webhook, late payment');
  const o4 = (await api('POST', '/payments/orders', { token: U.token, body: { purpose: 'coins', packageId: pkg.id } })).body;
  await api('POST', `/payments/orders/${o4.id}/cancel`, { token: U.token });
  check('cancelled order is failed', (await orderOf(U, o4)).status === 'failed');
  pay(o4.providerPayload.razorpayOrderId);
  const b4 = await balance(U);
  const o5 = (await api('POST', '/payments/orders', { token: U.token, body: { purpose: 'coins', packageId: pkg.id } })).body;
  const sync = await api('POST', '/dev/jobs/sync-razorpay-orders', { dev: true, body: { asOf: inMin(5) } });
  check('sync job finds the paid one', sync.body.paid >= 1 && (await orderOf(U, o4)).status === 'paid', sync.body);
  check('late payment still adds the coins', (await balance(U)) === b4 + pkg.coins);
  check('unpaid order stays pending', (await orderOf(U, o5)).status === 'pending');
  check('sync again changes nothing', (await api('POST', '/dev/jobs/sync-razorpay-orders', { dev: true, body: { asOf: inMin(5) } })).body.paid === 0);
  check('older than 30 min: sync leaves it to the expiry job', (await api('POST', '/dev/jobs/sync-razorpay-orders', { dev: true, body: { asOf: inMin(40) } })).body.paid === 0);

  const o6 = (await api('POST', '/payments/orders', { token: U.token, body: { purpose: 'coins', packageId: pkg.id } })).body;
  pay(o6.providerPayload.razorpayOrderId);
  const b6 = await balance(U);
  const exp = await api('POST', '/dev/jobs/expire-pending-orders', { dev: true, body: { asOf: new Date(Date.now() + 25 * 3_600_000).toISOString() } });
  check('expiry: unpaid order fails', exp.status === 200 && (await orderOf(U, o5)).status === 'failed', exp.body);
  check('expiry: paid at Razorpay -> paid, not failed', (await orderOf(U, o6)).status === 'paid' && (await balance(U)) === b6 + pkg.coins);

  section('Razorpay down, QA route');
  state.failCreate = true;
  const down = await api('POST', '/payments/orders', { token: U.token, body: { purpose: 'coins', packageId: pkg.id } });
  state.failCreate = false;
  check('Razorpay down -> 502 PAYMENT_PROVIDER_ERROR', down.status === 502 && code(down) === 'PAYMENT_PROVIDER_ERROR', down.body);
  const top = (await api('GET', '/wallet', { token: U.token })).body.items[0];
  check('that order failed at once, nothing pending', top?.status === 'failed' && (await orderOf(U, { id: top.orderId })).status === 'failed', top);
  const o7 = (await api('POST', '/payments/orders', { token: U.token, body: { purpose: 'coins', packageId: pkg.id } })).body;
  const b7 = await balance(U);
  const mp = await api('POST', `/dev/payments/orders/${o7.id}/mark-paid`, { dev: true });
  check('dev mark-paid still works on a Razorpay order', mp.body.status === 'paid' && (await balance(U)) === b7 + pkg.coins, mp.body);

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) console.log(`Failed:\n - ${failures.join('\n - ')}`);
  mock.close();
  process.exit(failures.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  mock.close();
  process.exit(1);
});
