import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { sendOtp, verifyOtp, refresh, logout } from '../services/auth.js';

const router = Router();

const limited = (limit, windowMs) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) =>
      res.status(429).json({ error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Please try again later.' } }),
  });

// Per-IP limits on top of the per-number OTP limit (protects against SMS pumping).
const otpSendLimit = limited(env.isProd ? 20 : 1000, 60 * 60 * 1000);
const authLimit = limited(env.isProd ? 60 : 1000, 15 * 60 * 1000);

router.post('/otp/send', otpSendLimit, async (req, res) => res.json(await sendOtp(req.body)));
router.post('/otp/verify', authLimit, async (req, res) => res.json(await verifyOtp(req.body)));
router.post('/refresh', authLimit, async (req, res) => res.json(await refresh(req.body)));
router.post('/logout', requireAuth, async (req, res) => res.json(await logout(req.sessionId)));

export default router;
