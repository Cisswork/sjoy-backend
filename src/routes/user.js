// Routes for any logged-in, active account (user side). Host-only actions check approval.
import { Router } from 'express';
import { requireActive, requireHost } from '../middleware/auth.js';
import { uploadSingle, MB } from '../middleware/upload.js';
import { listHosts, getHost } from '../services/hosts.js';
import { blockUser, unblockUser } from '../services/profile.js';
import { listConversations, openConversation, listMessages, sendText, sendVoice, markRead } from '../services/chat.js';
import {
  startCall,
  cancelCall,
  acceptCall,
  rejectCall,
  endCall,
  getCall,
  callRtc,
  listCalls,
} from '../services/calls.js';
import { startMatch, acceptMatch, skipMatch, declineMatch, cancelMatch } from '../services/match.js';
import {
  listRooms,
  getRoom,
  createRoom,
  joinRoom,
  leaveRoom,
  roomRtc,
  removeListener,
  endRoom,
  listGifts,
  sendGift,
} from '../services/rooms.js';
import { listPackages, createOrder, getOrder, wallet, walletLedger, vipStatus, createVipOrder } from '../services/payments.js';
import { createReport } from '../services/reports.js';

const router = Router();
router.use(requireActive);

// Hosts
router.get('/hosts', async (req, res) => res.json(await listHosts(req.user, req.query)));
router.get('/hosts/:id', async (req, res) => res.json(await getHost(req.params.id)));

// Chat
router.get('/conversations', async (req, res) => res.json(await listConversations(req.user, req.query)));
router.post('/conversations', async (req, res) => res.json(await openConversation(req.user, req.body)));
router.get('/conversations/:id/messages', async (req, res) =>
  res.json(await listMessages(req.user, req.params.id, req.query)),
);
router.post('/conversations/:id/messages', async (req, res) => res.json(await sendText(req.user, req.params.id, req.body)));
router.post('/conversations/:id/voice-notes', uploadSingle('file', 5 * MB), async (req, res) =>
  res.json(await sendVoice(req.user, req.params.id, req.file)),
);
router.post('/conversations/:id/read', async (req, res) => res.json(await markRead(req.user, req.params.id)));

// Block
router.post('/users/:id/block', async (req, res) => res.json(await blockUser(req.user, req.params.id)));
router.delete('/users/:id/block', async (req, res) => res.json(await unblockUser(req.user, req.params.id)));

// Calls
router.get('/calls', async (req, res) => res.json(await listCalls(req.user, req.query)));
router.post('/calls', async (req, res) => res.json(await startCall(req.user, req.body)));
router.get('/calls/:id', async (req, res) => res.json(await getCall(req.user, req.params.id)));
router.post('/calls/:id/cancel', async (req, res) => res.json(await cancelCall(req.user, req.params.id)));
router.post('/calls/:id/end', async (req, res) => res.json(await endCall(req.user, req.params.id)));
router.post('/calls/:id/rtc', async (req, res) => res.json(await callRtc(req.user, req.params.id)));
router.post('/calls/:id/accept', requireHost, async (req, res) => res.json(await acceptCall(req.user, req.params.id)));
router.post('/calls/:id/reject', requireHost, async (req, res) => res.json(await rejectCall(req.user, req.params.id)));

// Random match
router.post('/match/start', async (req, res) => res.json(await startMatch(req.user)));
router.post('/match/accept', async (req, res) => res.json(await acceptMatch(req.user, req.body)));
router.post('/match/skip', async (req, res) => res.json(await skipMatch(req.user, req.body)));
router.post('/match/decline', async (req, res) => res.json(await declineMatch(req.user, req.body)));
router.post('/match/cancel', async (req, res) => res.json(await cancelMatch(req.user)));

// Rooms
router.get('/rooms', async (req, res) => res.json(await listRooms(req.query)));
router.post('/rooms', requireHost, async (req, res) => res.json(await createRoom(req.user, req.body)));
router.get('/rooms/:id', async (req, res) => res.json(await getRoom(req.params.id)));
router.post('/rooms/:id/join', async (req, res) => res.json(await joinRoom(req.user, req.params.id)));
router.post('/rooms/:id/leave', async (req, res) => res.json(await leaveRoom(req.user, req.params.id)));
router.post('/rooms/:id/rtc', async (req, res) => res.json(await roomRtc(req.user, req.params.id)));
router.post('/rooms/:id/gifts', async (req, res) => res.json(await sendGift(req.user, req.params.id, req.body)));
router.post('/rooms/:id/listeners/:userId/remove', requireHost, async (req, res) =>
  res.json(await removeListener(req.user, req.params.id, req.params.userId)),
);
router.post('/rooms/:id/end', requireHost, async (req, res) => res.json(await endRoom(req.user, req.params.id)));

// Gifts, coins, wallet, VIP
router.get('/gifts', async (req, res) => res.json(await listGifts()));
router.get('/coin-packages', async (req, res) => res.json(await listPackages()));
router.post('/payments/orders', async (req, res) => res.json(await createOrder(req.user, req.body)));
router.get('/payments/orders/:id', async (req, res) => res.json(await getOrder(req.user, req.params.id)));
router.get('/wallet', async (req, res) => res.json(await wallet(req.user, req.query)));
router.get('/wallet/ledger', async (req, res) => res.json(await walletLedger(req.user, req.query)));
router.get('/vip', async (req, res) => res.json(await vipStatus(req.user)));
router.post('/vip/orders', async (req, res) => res.json(await createVipOrder(req.user)));

// Reports
router.post('/reports', async (req, res) => res.json(await createReport(req.user, req.body)));

export default router;
