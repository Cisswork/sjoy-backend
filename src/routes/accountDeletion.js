import { Router } from 'express';
import { perIp, MINUTE, HOUR } from '../middleware/rateLimit.js';
import { sendDeletionCode, confirmDeletion } from '../services/accountDeletion.js';

// Account deletion without a login: SMS code to the number, then delete. Same limits as login.
const router = Router();

router.post('/code', perIp(20, HOUR), async (req, res) => res.json(await sendDeletionCode(req.body)));
router.post('/confirm', perIp(60, 15 * MINUTE), async (req, res) => res.json(await confirmDeletion(req.body)));

export default router;
