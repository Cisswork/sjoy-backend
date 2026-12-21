// Small helpers shared by rooms.js, roomStage.js (seats) and roomChat.js.
import { notFound, forbidden, roomEnded } from '../lib/errors.js';
import { parseId, toId } from '../lib/ids.js';

// A gift this many coins or more (price x count), or one with an animation, plays full screen.
export const FULL_SCREEN_COINS = 99;

// icon: an emoji, or an image URL. animationUrl: a Lottie JSON file, or null.
export const serializeGift = (g) => ({
  id: toId('gft', g.id),
  name: g.name,
  icon: g.icon,
  animationUrl: g.animation_url || null,
  priceCoins: g.price_coins,
  fullScreen: g.price_coins >= FULL_SCREEN_COINS || !!g.animation_url,
  isActive: !!g.is_active,
});

export function roomIdFrom(param) {
  const id = parseId('room', param);
  if (!id) throw notFound('Room not found');
  return id;
}

// Every change to a room's listeners, seats or gifts locks the room row first, then accounts.
export const lockRoom = (trx, id) => trx('rooms').where({ id }).forUpdate().first();

export const currentParticipation = (q, roomId, userId) =>
  q('room_participants').where({ room_id: roomId, user_id: userId }).whereNull('left_at').first();

export async function hostRoom(trx, user, roomId, { live = false } = {}) {
  const room = await lockRoom(trx, roomId);
  if (!room) throw notFound('Room not found');
  if (room.host_id !== user.id) throw forbidden('Only the host of this room can do this');
  if (live && room.status !== 'live') throw roomEnded();
  return room;
}

// A live room the account is in: the host, or a listener inside now.
export async function roomMember(trx, user, roomId, { lock = false } = {}) {
  const room = lock ? await lockRoom(trx, roomId) : await trx('rooms').where({ id: roomId }).first();
  if (!room) throw notFound('Room not found');
  if (room.status !== 'live') throw roomEnded();
  const isHost = room.host_id === user.id;
  if (!isHost && !(await currentParticipation(trx, roomId, user.id))) throw forbidden('Join the room first');
  return { room, isHost };
}
