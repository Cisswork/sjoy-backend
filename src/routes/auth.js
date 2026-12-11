import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { perIp, MINUTE, HOUR } from '../middleware/rateLimit.js';
import { sendOtp, verifyOtp, refresh, logout } from '../services/auth.js';

const router = Router();

// Per-IP limits on top of the per-number OTP limit (protects against SMS pumping).
const otpSendLimit = perIp(20, HOUR);
const authLimit = perIp(60, 15 * MINUTE);

router.post('/otp/send', otpSendLimit, async (req, res) => res.json(await sendOtp(req.body)));
router.post('/otp/verify', authLimit, async (req, res) => res.json(await verifyOtp(req.body)));
router.post('/refresh', authLimit, async (req, res) => res.json(await refresh(req.body)));
router.post('/logout', requireAuth, async (req, res) => res.json(await logout(req.sessionId)));

export default router;
