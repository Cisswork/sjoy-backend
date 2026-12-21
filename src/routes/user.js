// Routes for any logged-in, active account (user side). Host-only actions check approval.
import { Router } from 'express';
import { requireActive, requireHost } from '../middleware/auth.js';
import { uploadSingle, MB } from '../middleware/upload.js';
import { perUser, MINUTE, HOUR } from '../middleware/rateLimit.js';
import { listHosts, getHost, addFavorite, removeFavorite, listFavorites } from '../services/hosts.js';
import { blockUser, unblockUser, listBlocked } from '../services/profile.js';
import { listNotifications, markNotificationRead, markAllNotificationsRead } from '../services/notifications.js';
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
  updateRoom,
} from '../services/rooms.js';
import { requestSeat, cancelSeatRequest, approveSeat, leaveSeat, muteSeat, removeFromSeat, lockSeat } from '../services/roomStage.js';
import { listRoomMessages, postRoomMessage } from '../services/roomChat.js';
import { listPackages, createOrder, getOrder, cancelOrder, confirmOrder, wallet, walletLedger, vipStatus, createVipOrder } from '../services/payments.js';
import { createReport } from '../services/reports.js';
import { rateCall } from '../services/ratings.js';

const router = Router();
router.use(requireActive);

// Per-account limits on writes that create rows, send pushes or cost the server.
// Generous for real use; they stop scripts and spam. (match/start is polled every ~3 s.)
const limit = {
  openChat: perUser(30, MINUTE),
  text: perUser(60, MINUTE),
  voice: perUser(20, MINUTE),
  block: perUser(30, MINUTE),
  favorite: perUser(60, MINUTE),
  call: perUser(20, MINUTE),
  match: perUser(60, MINUTE),
  room: perUser(30, MINUTE),
  gift: perUser(60, MINUTE),
  seat: perUser(60, MINUTE),
  roomChat: perUser(40, MINUTE),
  order: perUser(20, HOUR),
  cancelOrder: perUser(60, HOUR),
  confirmOrder: perUser(60, HOUR),
  report: perUser(20, HOUR),
};

// Hosts. /hosts/favorites comes before /hosts/:id so "favorites" is not read as an id.
router.get('/hosts', async (req, res) => res.json(await listHosts(req.user, req.query)));
router.get('/hosts/favorites', async (req, res) => res.json(await listFavorites(req.user, req.query)));
router.get('/hosts/:id', async (req, res) => res.json(await getHost(req.user, req.params.id)));
router.post('/hosts/:id/favorite', limit.favorite, async (req, res) => res.json(await addFavorite(req.user, req.params.id)));
router.delete('/hosts/:id/favorite', limit.favorite, async (req, res) =>
  res.json(await removeFavorite(req.user, req.params.id)),
);

// Chat
router.get('/conversations', async (req, res) => res.json(await listConversations(req.user, req.query)));
router.post('/conversations', limit.openChat, async (req, res) => res.json(await openConversation(req.user, req.body)));
router.get('/conversations/:id/messages', async (req, res) =>
  res.json(await listMessages(req.user, req.params.id, req.query)),
);
router.post('/conversations/:id/messages', limit.text, async (req, res) =>
  res.json(await sendText(req.user, req.params.id, req.body)),
);
router.post('/conversations/:id/voice-notes', limit.voice, uploadSingle('file', 5 * MB), async (req, res) =>
  res.json(await sendVoice(req.user, req.params.id, req.file)),
);
router.post('/conversations/:id/read', async (req, res) => res.json(await markRead(req.user, req.params.id)));

// Block. GET /users/blocked lists the people you blocked.
router.get('/users/blocked', async (req, res) => res.json(await listBlocked(req.user, req.query)));
router.post('/users/:id/block', limit.block, async (req, res) => res.json(await blockUser(req.user, req.params.id)));
router.delete('/users/:id/block', limit.block, async (req, res) => res.json(await unblockUser(req.user, req.params.id)));

// Calls
router.get('/calls', async (req, res) => res.json(await listCalls(req.user, req.query)));
router.post('/calls', limit.call, async (req, res) => res.json(await startCall(req.user, req.body)));
router.get('/calls/:id', async (req, res) => res.json(await getCall(req.user, req.params.id)));
router.post('/calls/:id/cancel', async (req, res) => res.json(await cancelCall(req.user, req.params.id)));
router.post('/calls/:id/end', async (req, res) => res.json(await endCall(req.user, req.params.id)));
router.post('/calls/:id/rtc', async (req, res) => res.json(await callRtc(req.user, req.params.id)));
// The caller rates the host once, after a call of at least ratingMinCallSeconds.
router.post('/calls/:id/rating', limit.call, async (req, res) => res.json(await rateCall(req.user, req.params.id, req.body)));
router.post('/calls/:id/accept', requireHost, async (req, res) => res.json(await acceptCall(req.user, req.params.id)));
router.post('/calls/:id/reject', requireHost, async (req, res) => res.json(await rejectCall(req.user, req.params.id)));

// Random match
router.post('/match/start', limit.match, async (req, res) => res.json(await startMatch(req.user)));
router.post('/match/accept', limit.match, async (req, res) => res.json(await acceptMatch(req.user, req.body)));
router.post('/match/skip', limit.match, async (req, res) => res.json(await skipMatch(req.user, req.body)));
router.post('/match/decline', async (req, res) => res.json(await declineMatch(req.user, req.body)));
router.post('/match/cancel', async (req, res) => res.json(await cancelMatch(req.user)));

// Rooms
router.get('/rooms', async (req, res) => res.json(await listRooms(req.user, req.query)));
router.post('/rooms', requireHost, limit.room, async (req, res) => res.json(await createRoom(req.user, req.body)));
router.get('/rooms/:id', async (req, res) => res.json(await getRoom(req.user, req.params.id)));
router.post('/rooms/:id/join', limit.room, async (req, res) => res.json(await joinRoom(req.user, req.params.id)));
router.post('/rooms/:id/leave', async (req, res) => res.json(await leaveRoom(req.user, req.params.id)));
router.post('/rooms/:id/rtc', async (req, res) => res.json(await roomRtc(req.user, req.params.id)));
router.post('/rooms/:id/gifts', limit.gift, async (req, res) => res.json(await sendGift(req.user, req.params.id, req.body)));
router.post('/rooms/:id/listeners/:userId/remove', async (req, res) =>
  res.json(await removeListener(req.user, req.params.id, req.params.userId)),
);
// No requireHost: only the room's own host gets past hostRoom (FORBIDDEN for anyone else).
router.post('/rooms/:id/end', async (req, res) => res.json(await endRoom(req.user, req.params.id)));
router.patch('/rooms/:id', limit.room, async (req, res) => res.json(await updateRoom(req.user, req.params.id, req.body)));
// Stage seats. The host approves, mutes, removes and locks; a listener asks, cancels and leaves.
router.post('/rooms/:id/seats/request', limit.seat, async (req, res) => res.json(await requestSeat(req.user, req.params.id, req.body)));
router.post('/rooms/:id/seats/request/cancel', limit.seat, async (req, res) => res.json(await cancelSeatRequest(req.user, req.params.id)));
router.post('/rooms/:id/seats/approve', limit.seat, async (req, res) => res.json(await approveSeat(req.user, req.params.id, req.body)));
router.post('/rooms/:id/seats/leave', limit.seat, async (req, res) => res.json(await leaveSeat(req.user, req.params.id)));
router.post('/rooms/:id/seats/:seat/mute', limit.seat, async (req, res) =>
  res.json(await muteSeat(req.user, req.params.id, req.params.seat, req.body)),
);
router.post('/rooms/:id/seats/:seat/remove', limit.seat, async (req, res) =>
  res.json(await removeFromSeat(req.user, req.params.id, req.params.seat)),
);
router.post('/rooms/:id/seats/:seat/lock', limit.seat, async (req, res) =>
  res.json(await lockSeat(req.user, req.params.id, req.params.seat, req.body)),
);
// Room chat: newest first, 50 a page; at most one message a second.
router.get('/rooms/:id/messages', async (req, res) => res.json(await listRoomMessages(req.user, req.params.id, req.query)));
router.post('/rooms/:id/messages', limit.roomChat, async (req, res) => res.json(await postRoomMessage(req.user, req.params.id, req.body)));

// Gifts, coins, wallet, VIP
router.get('/gifts', async (req, res) => res.json(await listGifts()));
router.get('/coin-packages', async (req, res) => res.json(await listPackages()));
router.post('/payments/orders', limit.order, async (req, res) => res.json(await createOrder(req.user, req.body)));
router.get('/payments/orders/:id', async (req, res) => res.json(await getOrder(req.user, req.params.id)));
router.post('/payments/orders/:id/cancel', limit.cancelOrder, async (req, res) => res.json(await cancelOrder(req.user, req.params.id)));
router.post('/payments/orders/:id/confirm', limit.confirmOrder, async (req, res) =>
  res.json(await confirmOrder(req.user, req.params.id, req.body)),
);
router.get('/wallet', async (req, res) => res.json(await wallet(req.user, req.query)));
router.get('/wallet/ledger', async (req, res) => res.json(await walletLedger(req.user, req.query)));
router.get('/vip', async (req, res) => res.json(await vipStatus(req.user)));
router.post('/vip/orders', limit.order, async (req, res) => res.json(await createVipOrder(req.user)));

// Notification list. read-all comes before :id/read.
router.get('/notifications', async (req, res) => res.json(await listNotifications(req.user, req.query)));
router.post('/notifications/read-all', async (req, res) => res.json(await markAllNotificationsRead(req.user)));
router.post('/notifications/:id/read', async (req, res) => res.json(await markNotificationRead(req.user, req.params.id)));

// Reports
router.post('/reports', limit.report, async (req, res) => res.json(await createReport(req.user, req.body)));

export default router;
