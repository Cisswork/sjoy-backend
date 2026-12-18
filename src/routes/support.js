// Help & Support for the app. requireAuth (not requireActive): a suspended or blocked account
// can still write to the team, for example to ask why.
import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { perUser, MINUTE, HOUR } from '../middleware/rateLimit.js';
import {
  listMyTickets,
  createTicket,
  getMyTicket,
  listTicketMessages,
  sendTicketMessage,
  markTicketRead,
  closeMyTicket,
} from '../services/support.js';

const router = Router();
router.use(requireAuth);

router.get('/tickets', async (req, res) => res.json(await listMyTickets(req.user, req.query)));
router.post('/tickets', perUser(10, HOUR), async (req, res) => res.json(await createTicket(req.user, req.body)));
router.get('/tickets/:id', async (req, res) => res.json(await getMyTicket(req.user, req.params.id)));
router.get('/tickets/:id/messages', async (req, res) => res.json(await listTicketMessages(req.user, req.params.id, req.query)));
router.post('/tickets/:id/messages', perUser(30, MINUTE), async (req, res) =>
  res.json(await sendTicketMessage(req.user, req.params.id, req.body)),
);
router.post('/tickets/:id/read', async (req, res) => res.json(await markTicketRead(req.user, req.params.id)));
router.post('/tickets/:id/close', async (req, res) => res.json(await closeMyTicket(req.user, req.params.id)));

export default router;
