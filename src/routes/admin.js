// Admin panel API: /v1/admin/*. Uses its own login (email + password) and session token,
// separate from the app's OTP login. Every change is written to the audit log.
import { Router } from 'express';
import { requireAdmin, allow } from '../middleware/adminAuth.js';
import { perIp, perAdmin, MINUTE } from '../middleware/rateLimit.js';
import { login, logout, me, changePassword } from '../services/admin/auth.js';
import { dashboard } from '../services/admin/dashboard.js';
import {
  listUsers,
  getUser,
  setUserStatus,
  userWalletLedger,
  userEarningsLedger,
  userCalls,
  userPayments,
  userReports,
} from '../services/admin/users.js';
import { listHostApplications, getHostApplication, approveHost, rejectHost, kycDocument } from '../services/admin/hosts.js';
import { listAudit } from '../services/admin/audit.js';

const router = Router();

// Behind the panel's server all logins may share one IP unless it forwards the browser's
// (X-Forwarded-For, see README); wrong passwords also lock the account after 5 tries.
const loginLimit = perIp(30, 15 * MINUTE);

router.post('/auth/login', loginLimit, async (req, res) =>
  res.json(await login(req.body, { ip: req.ip, userAgent: req.get('user-agent') ?? '' })),
);

router.use(requireAdmin);

router.get('/auth/me', async (req, res) => res.json(me(req)));
router.post('/auth/logout', async (req, res) => res.json(await logout(req.ctx, req.adminSessionId)));
router.post('/auth/password', perAdmin(10, 15 * MINUTE), async (req, res) =>
  res.json(await changePassword(req.ctx, req.adminSessionId, req.body)),
);

router.get('/dashboard', allow('dashboard.view'), async (req, res) => res.json(await dashboard(req.query)));

router.get('/users', allow('users.view'), async (req, res) => res.json(await listUsers(req.query)));
router.get('/users/:id', allow('users.view'), async (req, res) => res.json(await getUser(req.params.id)));
router.get('/users/:id/wallet-ledger', allow('users.view'), async (req, res) =>
  res.json(await userWalletLedger(req.params.id, req.query)),
);
router.get('/users/:id/earnings-ledger', allow('users.view'), async (req, res) =>
  res.json(await userEarningsLedger(req.params.id, req.query)),
);
router.get('/users/:id/calls', allow('users.view'), async (req, res) => res.json(await userCalls(req.params.id, req.query)));
router.get('/users/:id/payments', allow('users.view'), async (req, res) =>
  res.json(await userPayments(req.params.id, req.query)),
);
router.get('/users/:id/reports', allow('users.view'), async (req, res) =>
  res.json(await userReports(req.params.id, req.query)),
);
router.post('/users/:id/status', allow('users.status'), async (req, res) =>
  res.json(await setUserStatus(req.ctx, req.params.id, req.body)),
);

router.get('/hosts', allow('hosts.view'), async (req, res) => res.json(await listHostApplications(req.query)));
router.get('/hosts/:id', allow('hosts.view'), async (req, res) => res.json(await getHostApplication(req.admin, req.params.id)));
router.post('/hosts/:id/approve', allow('hosts.review'), async (req, res) => res.json(await approveHost(req.ctx, req.params.id)));
router.post('/hosts/:id/reject', allow('hosts.review'), async (req, res) =>
  res.json(await rejectHost(req.ctx, req.params.id, req.body)),
);
router.get('/hosts/:id/kyc/:kycId/:document', allow('kyc.documents'), async (req, res) => {
  const { file, type, name } = await kycDocument(req.ctx, req.params.id, req.params.kycId, req.params.document);
  res.set({
    'Content-Type': type,
    'Content-Disposition': `inline; filename="${name}"`,
    'Cache-Control': 'private, no-store',
  });
  res.sendFile(file, { dotfiles: 'deny' });
});

router.get('/audit-logs', allow('audit.view'), async (req, res) => res.json(await listAudit(req.query)));

export default router;
