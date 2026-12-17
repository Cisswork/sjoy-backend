// Server-to-server callbacks. No user token: each one is checked by its own signature.
import { Router } from 'express';
import { env } from '../config/env.js';
import { AppError, validation } from '../lib/errors.js';
import { webhookSignatureOk } from '../services/razorpay.js';
import { handleRazorpayEvent } from '../services/payments.js';

const router = Router();

// Razorpay dashboard -> Webhooks: URL <PUBLIC_BASE_URL>/v1/webhooks/razorpay, events
// payment.captured, payment.authorized, order.paid (payment.failed is fine too: it is ignored).
router.post('/razorpay', async (req, res) => {
  if (!env.razorpay?.webhookSecret) {
    throw new AppError(503, 'PAYMENT_PROVIDER_ERROR', 'Razorpay webhook is not set up on this server');
  }
  if (!req.rawBody || !webhookSignatureOk(req.rawBody, req.get('x-razorpay-signature'))) {
    throw validation('Invalid webhook signature');
  }
  res.json(await handleRazorpayEvent(req.body));
});

export default router;
