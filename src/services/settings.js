import { db } from '../db/knex.js';

// Admin-controlled values. Stored as JSON in the settings table.
const DEFAULTS = Object.freeze({
  voiceCoinsPerMinute: 4,
  videoCoinsPerMinute: 6,
  hostSharePercent: 40,
  vipName: 'VIP',
  vipPriceInr: 299,
  vipValidityDays: 30,
  vipBenefits: ['VIP badge on your profile, in chat, and in voice rooms'],
  roomEntryFeeCoins: null,
  // Listeners one room can hold. null: no limit.
  roomListenerLimit: null,
  // Of those, the last seats only VIP members can take (VIP priority access). Used only with a limit.
  roomVipSeats: 0,
  // Where users write for help; also shown on the legal pages. The pages themselves are written
  // under Legal pages in the panel (services/legal.js).
  supportEmail: null,
  // A host shows in the app's New tab for this many days after approval (users.host_approved_at).
  newHostDays: 5,
  // The app asks the caller for a rating only after a call at least this long; shorter ones cannot be rated.
  ratingMinCallSeconds: 60,
  // Gallery photos a host can have (pending and approved), plus one cover video of up to this many seconds.
  hostMaxPhotos: 10,
  coverVideoMaxSeconds: 15,
  // Stage seats in a voice room, besides the host's own seat.
  roomStageSeats: 15,
  // Words hidden as *** in room chat. Matched as whole words, any case.
  chatBlockedWords: ['fuck', 'fucker', 'fucking', 'bitch', 'bastard', 'asshole', 'slut', 'whore', 'dick', 'pussy', 'madarchod', 'behenchod', 'bhenchod', 'chutiya', 'chutiye', 'gandu', 'randi', 'harami', 'bhosdike', 'lavde', 'lund'],
});

export const SETTING_KEYS = Object.keys(DEFAULTS);

export async function getSettings(q = db) {
  const rows = await q('settings').select('key', 'value');
  const s = { ...DEFAULTS };
  for (const r of rows) {
    if (!(r.key in DEFAULTS)) continue;
    try {
      s[r.key] = JSON.parse(r.value);
    } catch {
      // keep default
    }
  }
  return s;
}

export async function updateSettings(patch, q = db) {
  const now = new Date();
  for (const [key, value] of Object.entries(patch)) {
    await q('settings')
      .insert({ key, value: JSON.stringify(value), updated_at: now })
      .onConflict('key')
      .merge({ value: JSON.stringify(value), updated_at: now });
  }
}

// links: the legal page URLs and versions (legalLinks() in services/legal.js).
// banners: the active promo banners (activeBanners() in services/banners.js).
export function publicConfig(s, links = {}, banners = []) {
  return {
    voiceCoinsPerMinute: s.voiceCoinsPerMinute,
    videoCoinsPerMinute: s.videoCoinsPerMinute,
    hostSharePercent: s.hostSharePercent,
    platformSharePercent: 100 - s.hostSharePercent,
    vipName: s.vipName,
    vipPriceInr: s.vipPriceInr,
    vipValidityDays: s.vipValidityDays,
    vipBenefits: s.vipBenefits,
    roomEntryFeeCoins: s.roomEntryFeeCoins,
    roomListenerLimit: s.roomListenerLimit,
    roomVipSeats: roomVipSeats(s),
    ...links,
    supportEmail: s.supportEmail,
    newHostDays: s.newHostDays,
    ratingMinCallSeconds: s.ratingMinCallSeconds,
    hostMaxPhotos: s.hostMaxPhotos,
    coverVideoMaxSeconds: s.coverVideoMaxSeconds,
    roomStageSeats: s.roomStageSeats,
    banners,
  };
}

const hasLimit = (s) => Number.isInteger(s.roomListenerLimit) && s.roomListenerLimit > 0;

// VIP-only seats in effect: 0 without a limit, and never all the seats.
export function roomVipSeats(s) {
  if (!hasLimit(s)) return 0;
  const seats = Number.isInteger(s.roomVipSeats) ? s.roomVipSeats : 0;
  return Math.max(0, Math.min(seats, s.roomListenerLimit - 1));
}

// Seats a listener may fill: everyone up to limit - VIP seats, VIP members up to the limit.
// null: no limit.
export function roomSeatLimit(s, isVip) {
  if (!hasLimit(s)) return null;
  return isVip ? s.roomListenerLimit : s.roomListenerLimit - roomVipSeats(s);
}

export const rateFor = (s, type) => (type === 'video' ? s.videoCoinsPerMinute : s.voiceCoinsPerMinute);

// Host credit = round(coins * percent / 100). Platform keeps the rest.
export function splitShare(coins, hostPercent) {
  const host = Math.round((coins * hostPercent) / 100);
  return { host, platform: coins - host };
}

// The fee a paid room charges right now, or 0.
export function roomFee(room, s) {
  const fee = s.roomEntryFeeCoins;
  return room.is_paid && Number.isInteger(fee) && fee > 0 ? fee : 0;
}
