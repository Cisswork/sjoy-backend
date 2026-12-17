// Razorpay REST calls and signature checks. The keys live only in the server .env: the app gets
// the key id (it is public) and Razorpay's order id, never the key secret or the webhook secret.
import crypto from 'node:crypto';
import { env } from '../config/env.js';

const TIMEOUT_MS = 15_000;

async function call(method, path, body) {
  const { keyId, keySecret, apiBase } = env.razorpay;
  const res = await fetch(`${apiBase}/v1${path}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Razorpay ${method} ${path}: ${res.status} ${data?.error?.description ?? ''}`.trim());
    err.status = res.status;
    throw err;
  }
  return data;
}

// amount is in paise. Notes values must be strings (Razorpay shows them in the dashboard).
export const createRazorpayOrder = ({ amountPaise, receipt, notes }) =>
  call('POST', '/orders', { amount: amountPaise, currency: 'INR', receipt, notes });

export const fetchOrderPayments = async (razorpayOrderId) =>
  (await call('GET', `/orders/${encodeURIComponent(razorpayOrderId)}/payments`)).items ?? [];

export const fetchPayment = (paymentId) => call('GET', `/payments/${encodeURIComponent(paymentId)}`);

export const capturePayment = (paymentId, amountPaise) =>
  call('POST', `/payments/${encodeURIComponent(paymentId)}/capture`, { amount: amountPaise, currency: 'INR' });

const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');

function sameHex(expected, given) {
  const a = Buffer.from(expected);
  const b = Buffer.from(String(given ?? ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// What Checkout hands the app on success: HMAC-SHA256 of "order_id|payment_id" with the key secret.
export const checkoutSignatureOk = (razorpayOrderId, paymentId, signature) =>
  sameHex(hmac(env.razorpay.keySecret, `${razorpayOrderId}|${paymentId}`), signature);

// X-Razorpay-Signature: HMAC-SHA256 of the raw request body with the webhook secret.
export const webhookSignatureOk = (rawBody, signature) => sameHex(hmac(env.razorpay.webhookSecret, rawBody), signature);
