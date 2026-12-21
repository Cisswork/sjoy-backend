// DEVELOPMENT ONLY. Stand-ins for the admin panel and the payment webhook so the apps can be
// tested end to end. Mounted only when NODE_ENV=development and ENABLE_DEV_ROUTES=true,
// and every request needs header  x-dev-key: <DEV_ROUTES_KEY>.
import crypto from 'node:crypto';
import { Router } from 'express';
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { AppError, validation, notFound } from '../lib/errors.js';
import { z, parse } from '../lib/validate.js';
import { parseId } from '../lib/ids.js';
import { account } from '../services/serializers.js';
import { reviewHost } from '../services/hosts.js';
import { markOrderPaid, markOrderFailed, expirePendingOrders, syncRazorpayOrders } from '../services/payments.js';
import { setRoomPaid, closeEmptyRooms, announceRoomSettings } from '../services/rooms.js';
import { settlePayout } from '../services/earnings.js';
import { getSettings, updateSettings, publicConfig } from '../services/settings.js';
import { activeBanners } from '../services/banners.js';
import { recomputeRanking } from '../services/ranking.js';
import { endUserActivity } from '../services/presence.js';
import { disconnectUser } from '../services/realtime.js';
import { eraseDeletedAccounts } from '../services/accountErase.js';
import { notifyUser, cleanupNotifications } from '../services/notifications.js';
import { legalLinks } from '../services/legal.js';

const router = Router();

router.use((req, res, next) => {
  const given = Buffer.from(String(req.get('x-dev-key') ?? ''));
  const expected = Buffer.from(env.devRoutesKey);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    throw new AppError(401, 'UNAUTHORIZED', 'Missing or wrong x-dev-key');
  }
  next();
});

function idOf(prefix, value) {
  const id = parseId(prefix, value);
  if (!id) throw notFound();
  return id;
}

router.post('/hosts/:id/approve', async (req, res) => res.json(await reviewHost(idOf('usr', req.params.id), 'approved')));
router.post('/hosts/:id/reject', async (req, res) =>
  res.json(await reviewHost(idOf('usr', req.params.id), 'rejected', req.body?.reason ?? null)),
);

router.post('/payments/orders/:id/mark-paid', async (req, res) => res.json(await markOrderPaid(idOf('ord', req.params.id))));
router.post('/payments/orders/:id/mark-failed', async (req, res) =>
  res.json(await markOrderFailed(idOf('ord', req.params.id))),
);

router.post('/rooms/:id/paid', async (req, res) => {
  const { isPaid } = parse(z.object({ isPaid: z.boolean('isPaid must be true or false') }), req.body);
  res.json(await setRoomPaid(idOf('room', req.params.id), isPaid));
});

router.post('/payouts/:id/paid', async (req, res) => res.json(await settlePayout(idOf('pay', req.params.id), 'paid')));
router.post('/payouts/:id/reject', async (req, res) =>
  res.json(await settlePayout(idOf('pay', req.params.id), 'rejected', req.body?.reason ?? null)),
);

router.post('/users/:id/status', async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['active', 'suspended', 'blocked'], 'Invalid status') }), req.body);
  const id = idOf('usr', req.params.id);
  // A deleted account stays deleted.
  const updated = await db('users').where({ id }).whereNot('status', 'deleted').update({ status, updated_at: new Date() });
  if (!updated) throw notFound('User not found');
  if (status !== 'active') {
    // Stop billing and earning right away, tell the other side, then drop the sockets.
    await endUserActivity(id, { admin: true });
    disconnectUser(id);
  }
  res.json(account(await db('users').where({ id }).first()));
});

// Sends a test notification to every logged-in device of a user and says what happened.
// It is also kept in the user's notification list (type "test").
router.post('/push/test', async (req, res) => {
  const { userId, title, body } = parse(
    z.object({
      userId: z.string('userId is required'),
      title: z.string().trim().min(1).max(100).optional(),
      body: z.string().trim().min(1).max(300).optional(),
    }),
    req.body ?? {},
  );
  const id = idOf('usr', userId);
  if (!(await db('users').where({ id }).first('id'))) throw notFound('User not found');
  const { notification, push } = await notifyUser(id, {
    title: title ?? 'SJoy test',
    body: body ?? 'Push notifications work.',
    data: { type: 'test' },
  });
  res.json({ ...(await push), notificationId: notification?.id ?? null });
});

// The hourly jobs, run now or as if it were `asOf` (to test them without waiting).
const asOfSchema = z.object({ asOf: z.iso.datetime({ offset: true, message: 'asOf must be an ISO date-time' }).optional() });
const asOfDate = (body) => {
  const { asOf } = parse(asOfSchema, body ?? {});
  return asOf ? new Date(asOf) : new Date();
};
router.post('/jobs/erase-deleted-accounts', async (req, res) => res.json({ erased: await eraseDeletedAccounts(asOfDate(req.body)) }));
router.post('/jobs/expire-pending-orders', async (req, res) => res.json({ expired: await expirePendingOrders(asOfDate(req.body)) }));
router.post('/jobs/sync-razorpay-orders', async (req, res) => res.json({ paid: await syncRazorpayOrders(asOfDate(req.body)) }));
router.post('/jobs/close-empty-rooms', async (req, res) => res.json({ closed: await closeEmptyRooms(asOfDate(req.body)) }));
router.post('/jobs/ranking', async (req, res) => res.json(await recomputeRanking(asOfDate(req.body))));
router.post('/jobs/cleanup-notifications', async (req, res) => res.json({ deleted: await cleanupNotifications(asOfDate(req.body)) }));

const settingsSchema = z
  .object({
    voiceCoinsPerMinute: z.number().int().positive(),
    videoCoinsPerMinute: z.number().int().positive(),
    hostSharePercent: z.number().int().min(0).max(100),
    vipName: z.string().trim().min(1).max(30),
    vipPriceInr: z.number().int().positive(),
    vipValidityDays: z.number().int().positive(),
    vipBenefits: z.array(z.string().min(1)).min(1),
    roomEntryFeeCoins: z.number().int().positive().nullable(),
    roomListenerLimit: z.number().int().min(2).max(10000).nullable(),
    roomVipSeats: z.number().int().min(0).max(10000),
    newHostDays: z.number().int().min(1).max(90),
    ratingMinCallSeconds: z.number().int().min(0).max(3600),
    hostMaxPhotos: z.number().int().min(1).max(20),
    coverVideoMaxSeconds: z.number().int().min(5).max(60),
    roomStageSeats: z.number().int().min(1).max(30),
  })
  .partial()
  .strict();

router.patch('/config', async (req, res) => {
  const patch = parse(settingsSchema, req.body);
  if (!Object.keys(patch).length) throw validation('Send at least one setting');
  const before = await getSettings();
  await updateSettings(patch);
  const after = await getSettings();
  await announceRoomSettings(before, after);
  res.json(publicConfig(after, legalLinks(), await activeBanners()));
});

export default router;
