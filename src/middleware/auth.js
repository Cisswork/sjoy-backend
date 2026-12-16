import { AppError, hostNotApproved, accountDeleted } from '../lib/errors.js';
import { verifyAccessToken } from '../services/auth.js';

export function bearer(req) {
  const h = req.get('authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : null;
}

export function accountStatusError(status) {
  if (status === 'deleted') return accountDeleted();
  return status === 'blocked'
    ? new AppError(403, 'ACCOUNT_BLOCKED', 'Your account has been blocked')
    : new AppError(403, 'ACCOUNT_SUSPENDED', 'Your account has been suspended');
}

// Logged in, any status. Used by GET /me and logout so a suspended app can still read its state.
export async function requireAuth(req, res, next) {
  const { user, sessionId } = await verifyAccessToken(bearer(req));
  req.user = user;
  req.sessionId = sessionId;
  next();
}

// Logged in and active. Suspended or blocked accounts get 403 here.
export async function requireActive(req, res, next) {
  const { user, sessionId } = await verifyAccessToken(bearer(req));
  if (user.status !== 'active') throw accountStatusError(user.status);
  req.user = user;
  req.sessionId = sessionId;
  next();
}

// Use after requireActive.
export function requireHost(req, res, next) {
  if (req.user.host_verification !== 'approved') throw hostNotApproved();
  next();
}
