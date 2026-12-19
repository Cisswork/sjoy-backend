// Admin panel API: /v1/admin/*. Uses its own login (email + password) and session token,
// separate from the app's OTP login. Every change is written to the audit log.
import { Router } from 'express';
import { requireAdmin, allow } from '../middleware/adminAuth.js';
import { perIp, perAdmin, MINUTE, HOUR } from '../middleware/rateLimit.js';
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
  setUserVip,
} from '../services/admin/users.js';
import { listHostApplications, getHostApplication, approveHost, rejectHost, kycDocument } from '../services/admin/hosts.js';
import { listAudit, audit } from '../services/admin/audit.js';
import { listPayouts, getPayout, markPayoutPaid, rejectPayout } from '../services/admin/payouts.js';
import { listPayments } from '../services/admin/payments.js';
import {
  adminSettings,
  patchSettings,
  listCoinPackages,
  createCoinPackage,
  updateCoinPackage,
  listGifts,
  createGift,
  updateGift,
} from '../services/admin/catalog.js';
import { listAdmins, createAdmin, updateAdmin, setAdminStatus, resetAdminPassword } from '../services/admin/admins.js';
import { listReports, getReport, reviewReport } from '../services/admin/reports.js';
import { liveNow, endCallByAdmin, endRoomByAdmin, setRoomEntryByAdmin } from '../services/admin/live.js';
import { adjustCoins } from '../services/admin/coins.js';
import { adminListPages, adminGetPage, adminSavePage } from '../services/legal.js';
import { adminListTickets, adminGetTicket, adminReply, adminCloseTicket, adminReopenTicket } from '../services/support.js';
import { audienceCounts, listBroadcasts, getBroadcast, sendBroadcast } from '../services/admin/broadcasts.js';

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
router.post('/users/:id/coins', allow('coins.adjust'), perAdmin(60, 15 * MINUTE), async (req, res) =>
  res.json(await adjustCoins(req.ctx, req.params.id, req.body)),
);
router.post('/users/:id/vip', allow('vip.manage'), perAdmin(60, 15 * MINUTE), async (req, res) =>
  res.json(await setUserVip(req.ctx, req.params.id, req.body)),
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

router.get('/payouts', allow('payouts.view'), async (req, res) => res.json(await listPayouts(req.query)));
router.get('/payouts/:id', allow('payouts.view'), async (req, res) => res.json(await getPayout(req.ctx, req.params.id)));
router.post('/payouts/:id/paid', allow('payouts.manage'), async (req, res) =>
  res.json(await markPayoutPaid(req.ctx, req.params.id, req.body)),
);
router.post('/payouts/:id/reject', allow('payouts.manage'), async (req, res) =>
  res.json(await rejectPayout(req.ctx, req.params.id, req.body)),
);

router.get('/payments', allow('payments.view'), async (req, res) => res.json(await listPayments(req.query)));

router.get('/settings', allow('settings.view'), async (req, res) => res.json(await adminSettings()));
router.patch('/settings', allow('settings.edit'), async (req, res) => res.json(await patchSettings(req.ctx, req.body)));
router.get('/coin-packages', allow('settings.view'), async (req, res) => res.json(await listCoinPackages()));
router.post('/coin-packages', allow('settings.edit'), async (req, res) => res.json(await createCoinPackage(req.ctx, req.body)));
router.patch('/coin-packages/:id', allow('settings.edit'), async (req, res) =>
  res.json(await updateCoinPackage(req.ctx, req.params.id, req.body)),
);
router.get('/gifts', allow('settings.view'), async (req, res) => res.json(await listGifts()));
router.post('/gifts', allow('settings.edit'), async (req, res) => res.json(await createGift(req.ctx, req.body)));
router.patch('/gifts/:id', allow('settings.edit'), async (req, res) => res.json(await updateGift(req.ctx, req.params.id, req.body)));

// New and reset passwords are in the response once, so these are rate limited like logins.
const passwordLimit = perAdmin(30, 15 * MINUTE);
router.get('/admins', allow('admins.manage'), async (req, res) => res.json(await listAdmins()));
router.post('/admins', allow('admins.manage'), passwordLimit, async (req, res) => res.json(await createAdmin(req.ctx, req.body)));
router.patch('/admins/:id', allow('admins.manage'), async (req, res) => res.json(await updateAdmin(req.ctx, req.params.id, req.body)));
router.post('/admins/:id/status', allow('admins.manage'), async (req, res) =>
  res.json(await setAdminStatus(req.ctx, req.params.id, req.body)),
);
router.post('/admins/:id/reset-password', allow('admins.manage'), passwordLimit, async (req, res) =>
  res.json(await resetAdminPassword(req.ctx, req.params.id)),
);

router.get('/reports', allow('reports.view'), async (req, res) => res.json(await listReports(req.query)));
router.get('/reports/:id', allow('reports.view'), async (req, res) => res.json(await getReport(req.ctx, req.params.id)));
router.post('/reports/:id/review', allow('reports.review'), async (req, res) =>
  res.json(await reviewReport(req.ctx, req.params.id, req.body)),
);

router.get('/live', allow('live.view'), async (req, res) => res.json(await liveNow()));
router.post('/calls/:id/end', allow('live.end'), async (req, res) => res.json(await endCallByAdmin(req.ctx, req.params.id, req.body)));
router.post('/rooms/:id/end', allow('live.end'), async (req, res) => res.json(await endRoomByAdmin(req.ctx, req.params.id, req.body)));
router.post('/rooms/:id/entry', allow('rooms.entry'), async (req, res) =>
  res.json(await setRoomEntryByAdmin(req.ctx, req.params.id, req.body)),
);

// Legal pages. Saving writes page.update to the audit log (in the same transaction).
router.get('/pages', allow('legal.view'), async (req, res) => res.json(await adminListPages()));
router.get('/pages/:slug', allow('legal.view'), async (req, res) => res.json(await adminGetPage(req.params.slug)));
router.put('/pages/:slug', allow('legal.edit'), perAdmin(30, MINUTE), async (req, res) =>
  res.json(
    await adminSavePage(req.params.slug, req.body, {
      adminId: req.ctx.admin.id,
      audit: (trx, details) => audit(trx, req.ctx, 'page.update', { targetType: 'page', details: { page: req.params.slug, ...details } }),
    }),
  ),
);

// Help & Support tickets.
router.get('/support/tickets', allow('support.view'), async (req, res) => res.json(await adminListTickets(req.query)));
router.get('/support/tickets/:id', allow('support.view'), async (req, res) => res.json(await adminGetTicket(req.params.id)));
router.post('/support/tickets/:id/messages', allow('support.reply'), perAdmin(60, MINUTE), async (req, res) =>
  res.json(await adminReply(req.ctx, req.params.id, req.body)),
);
router.post('/support/tickets/:id/close', allow('support.reply'), async (req, res) => res.json(await adminCloseTicket(req.ctx, req.params.id)));
router.post('/support/tickets/:id/reopen', allow('support.reply'), async (req, res) => res.json(await adminReopenTicket(req.ctx, req.params.id)));

// Notifications sent from the panel (subject and message) to chosen accounts or a group.
router.get('/notifications/audiences', allow('notifications.send'), async (req, res) => res.json(await audienceCounts()));
router.get('/notifications', allow('notifications.send'), async (req, res) => res.json(await listBroadcasts(req.query)));
router.get('/notifications/:id', allow('notifications.send'), async (req, res) => res.json(await getBroadcast(req.params.id)));
router.post('/notifications', allow('notifications.send'), perAdmin(30, HOUR), async (req, res) => res.json(await sendBroadcast(req.ctx, req.body)));

router.get('/audit-logs', allow('audit.view'), async (req, res) => res.json(await listAudit(req.query)));

export default router;
