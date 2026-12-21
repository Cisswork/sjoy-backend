import { Router } from 'express';
import { requireActive, requireHost } from '../middleware/auth.js';
import { uploadFields, uploadToDisk, MB } from '../middleware/upload.js';
import { perUser, HOUR } from '../middleware/rateLimit.js';
import { applyAsHost, getVerification, setAvailability, acceptHostAgreement } from '../services/hosts.js';
import { earnings, requestPayout, listPayouts } from '../services/earnings.js';
import { listMyMedia, uploadMedia, reorderMedia, deleteMedia, VIDEO_MAX_BYTES } from '../services/hostMedia.js';

const router = Router();
router.use(requireActive);

// Any logged-in account can apply and read its status.
router.post('/verification', uploadFields(['identity', 'ageProof'], 8 * MB), async (req, res) =>
  res.json(await applyAsHost(req.user, req.body, req.files)),
);
router.get('/verification', async (req, res) => res.json(await getVerification(req.user)));
// A newer Host Agreement (mustAcceptAgreement in GET /host/verification).
router.post('/agreement-acceptance', async (req, res) => res.json(await acceptHostAgreement(req.user, req.body)));

// Approved hosts only.
router.patch('/availability', requireHost, async (req, res) => res.json(await setAvailability(req.user, req.body)));
router.get('/earnings', requireHost, async (req, res) => res.json(await earnings(req.user, req.query)));
router.post('/payouts', requireHost, async (req, res) => res.json(await requestPayout(req.user, req.body)));
router.get('/payouts', requireHost, async (req, res) => res.json(await listPayouts(req.user)));

// Gallery photos and cover video. Each upload waits for an admin before anyone else sees it.
router.get('/media', requireHost, async (req, res) => res.json(await listMyMedia(req.user)));
router.post('/media', requireHost, perUser(30, HOUR), uploadToDisk('file', VIDEO_MAX_BYTES), async (req, res) =>
  res.json(await uploadMedia(req.user, req.body, req.file)),
);
router.put('/media/order', requireHost, async (req, res) => res.json(await reorderMedia(req.user, req.body)));
router.delete('/media/:id', requireHost, async (req, res) => res.json(await deleteMedia(req.user, req.params.id)));

export default router;
