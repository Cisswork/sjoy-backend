import { Router } from 'express';
import { requireAuth, requireActive } from '../middleware/auth.js';
import { uploadSingle, MB } from '../middleware/upload.js';
import { account } from '../services/serializers.js';
import {
  updateProfile,
  setAvatar,
  confirmAge,
  setDevice,
  removeDevice,
  deleteAccount,
  acceptTerms,
  getUserSettings,
  updateUserSettings,
} from '../services/profile.js';
import { perUser, MINUTE, HOUR } from '../middleware/rateLimit.js';
import { currentCall } from '../services/calls.js';
import { currentRoom } from '../services/rooms.js';

const router = Router();

// GET /me works for suspended/blocked accounts so the app can show their status.
router.get('/', requireAuth, (req, res) => res.json(account(req.user)));
router.patch('/', requireActive, async (req, res) => res.json(await updateProfile(req.user, req.body)));
router.post('/avatar', requireActive, uploadSingle('file', 5 * MB), async (req, res) =>
  res.json(await setAvatar(req.user, req.file)),
);
// What is still open for you: the app asks on start, on resume and after the socket reconnects,
// so a call or room it lost track of (crash, restart) can be shown again or ended.
router.get('/activity', requireAuth, async (req, res) => {
  const [call, seat] = await Promise.all([currentCall(req.user.id), currentRoom(req.user.id)]);
  res.json({ call, room: seat?.room ?? null, roomRole: seat?.role ?? null });
});
router.post('/age-confirmation', requireActive, async (req, res) => res.json(await confirmAge(req.user, req.body)));
// Accepts the current Terms & Conditions (with the Privacy Policy). Any status, so the
// acceptance screen never gets stuck.
router.post('/terms-acceptance', requireAuth, async (req, res) => res.json(await acceptTerms(req.user, req.body)));
// Push settings of the account (all its devices).
router.get('/settings', requireAuth, async (req, res) => res.json(await getUserSettings(req.user)));
router.patch('/settings', requireActive, perUser(30, MINUTE), async (req, res) => res.json(await updateUserSettings(req.user, req.body)));
// Push token of this login. Any status, so a suspended account still hears when it is reinstated.
router.put('/device', requireAuth, perUser(60, HOUR), async (req, res) => res.json(await setDevice(req.user, req.sessionId, req.body)));
router.delete('/device', requireAuth, perUser(60, HOUR), async (req, res) => res.json(await removeDevice(req.user, req.sessionId)));
// Any status may delete its account (app-store rule), so this uses requireAuth.
router.delete('/', requireAuth, perUser(5, HOUR), async (req, res) => res.json(await deleteAccount(req.user)));

export default router;
