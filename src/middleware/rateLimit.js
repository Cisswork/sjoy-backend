import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';

// Production limits are the real ones. Development multiplies them so the smoke test and
// manual testing never hit them. Memory store: counts are per server process.
const SCALE = env.isProd ? 1 : 50;

const tooMany = (req, res) =>
  res.status(429).json({ error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Please try again later.' } });

// Per client IP. Behind nginx / a load balancer set TRUST_PROXY=1, otherwise every user
// shares the proxy's IP and these limits apply to everyone together.
// handler: what to answer when the limit is hit (web pages answer with HTML).
export const perIp = (limit, windowMs, handler = tooMany) =>
  rateLimit({ windowMs, limit: limit * SCALE, standardHeaders: 'draft-8', legacyHeaders: false, handler });

// Per logged-in account. Use after requireActive / requireAuth.
export const perUser = (limit, windowMs) =>
  rateLimit({
    windowMs,
    limit: limit * SCALE,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `usr:${req.user.id}`,
    handler: tooMany,
  });

// Per admin account. Use after requireAdmin.
export const perAdmin = (limit, windowMs) =>
  rateLimit({
    windowMs,
    limit: limit * SCALE,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `adm:${req.admin.id}`,
    handler: tooMany,
  });

export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
