import { Router } from 'express';
import { requireAuth, requireActive } from '../middleware/auth.js';
import { uploadSingle, MB } from '../middleware/upload.js';
import { account } from '../services/serializers.js';
import { updateProfile, setAvatar, confirmAge, setDevice } from '../services/profile.js';

const router = Router();

// GET /me works for suspended/blocked accounts so the app can show their status.
router.get('/', requireAuth, (req, res) => res.json(account(req.user)));
router.patch('/', requireActive, async (req, res) => res.json(await updateProfile(req.user, req.body)));
router.post('/avatar', requireActive, uploadSingle('file', 5 * MB), async (req, res) =>
  res.json(await setAvatar(req.user, req.file)),
);
router.post('/age-confirmation', requireActive, async (req, res) => res.json(await confirmAge(req.user, req.body)));
router.put('/device', requireActive, async (req, res) => res.json(await setDevice(req.user, req.sessionId, req.body)));

export default router;
