import { forbidden } from '../lib/errors.js';
import { authenticate } from '../services/admin/auth.js';
import { can } from '../services/admin/permissions.js';
import { bearer } from './auth.js';

// Admin panel token (not the app's JWT). Sets req.admin and req.ctx = { admin, ip } for the audit log.
export async function requireAdmin(req, res, next) {
  const { admin, sessionId, expiresAt } = await authenticate(bearer(req));
  req.admin = admin;
  req.adminSessionId = sessionId;
  req.adminSessionExpiresAt = expiresAt;
  req.ctx = { admin, ip: req.ip };
  next();
}

// Use after requireAdmin.
export const allow = (permission) => (req, res, next) => {
  if (!can(req.admin.role, permission)) throw forbidden('Your admin role cannot do this');
  next();
};
