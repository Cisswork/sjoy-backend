// Thin wrapper around the Socket.IO server so services can emit without importing it.
// Socket rooms: "user:<id>" for each account, "vroom:<id>" for each voice room.
let io = null;

export function setIo(server) {
  io = server;
}

export function emitToUser(userId, event, payload) {
  io?.to(`user:${userId}`).emit(event, payload);
}

// Every connected account except the given user ids.
export function emitToAllExcept(userIds, event, payload) {
  if (!io) return;
  const target = userIds.length ? io.except(userIds.map((id) => `user:${id}`)) : io;
  target.emit(event, payload);
}

export function emitToVoiceRoom(roomId, event, payload) {
  io?.to(`vroom:${roomId}`).emit(event, payload);
}

export function joinVoiceRoom(userId, roomId) {
  io?.in(`user:${userId}`).socketsJoin(`vroom:${roomId}`);
}

export function leaveVoiceRoom(userId, roomId) {
  io?.in(`user:${userId}`).socketsLeave(`vroom:${roomId}`);
}

export function closeVoiceRoom(roomId) {
  io?.in(`vroom:${roomId}`).socketsLeave(`vroom:${roomId}`);
}

// Used when an admin suspends or blocks an account.
export function disconnectUser(userId) {
  io?.in(`user:${userId}`).disconnectSockets(true);
}

export async function isUserConnected(userId) {
  if (!io) return false;
  const sockets = await io.in(`user:${userId}`).fetchSockets();
  return sockets.length > 0;
}
