import { Router } from 'express';
import { requireActive, requireHost } from '../middleware/auth.js';
import { uploadFields, MB } from '../middleware/upload.js';
import { applyAsHost, getVerification, setAvailability, acceptHostAgreement } from '../services/hosts.js';
import { earnings, requestPayout, listPayouts } from '../services/earnings.js';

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

export default router;
