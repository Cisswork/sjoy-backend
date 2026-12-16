// Socket.IO. The app connects with the access token:
//   io(BASE_URL, { auth: { token: accessToken } })
// Server -> app events only (see README). Each account is in "user:<id>";
// voice room members are in "vroom:<id>".
import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { verifyAccessToken } from '../services/auth.js';
import { accountStatusError } from '../middleware/auth.js';
import { setIo } from '../services/realtime.js';
import { currentVoiceRoomIds } from '../services/rooms.js';
import { onSocketConnected, onSocketDisconnected } from '../services/presence.js';

export function initSockets(httpServer) {
  const io = new Server(httpServer, {
    cors: { origin: env.corsOrigins.length ? env.corsOrigins : !env.isProd },
  });

  io.use(async (socket, next) => {
    try {
      const raw = socket.handshake.auth?.token || socket.handshake.headers?.authorization || '';
      const token = String(raw).replace(/^Bearer\s+/i, '');
      const { user } = await verifyAccessToken(token);
      if (user.status !== 'active') {
        const err = new Error('ACCOUNT_NOT_ACTIVE');
        err.data = { code: accountStatusError(user.status).code };
        return next(err);
      }
      socket.data.userId = user.id;
      next();
    } catch (e) {
      const err = new Error('UNAUTHORIZED');
      err.data = { code: e.code || 'UNAUTHORIZED', message: e.message };
      next(err);
    }
  });

  io.on('connection', async (socket) => {
    const userId = socket.data.userId;
    socket.join(`user:${userId}`);
    onSocketConnected(userId);
    socket.on('disconnect', () => onSocketDisconnected(userId));
    try {
      for (const roomId of await currentVoiceRoomIds(userId)) socket.join(`vroom:${roomId}`);
    } catch (err) {
      console.error('[socket] rejoin rooms failed', err);
    }
  });

  setIo(io);
  return io;
}
