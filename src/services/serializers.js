import { db } from '../db/knex.js';
import { toId } from '../lib/ids.js';
import { mediaUrl } from '../lib/files.js';

export const iso = (d) => (d ? new Date(d).toISOString() : null);

export const isVipActive = (u, now = new Date()) => !!u.vip_expires_at && new Date(u.vip_expires_at) > now;

// Level from lifetime coins spent plus earned (refreshed every 15 minutes, see jobs/ranking.js):
// level n needs 50 * n^2 coins (level 1 = 50, level 10 = 5,000, level 30 = 45,000).
export const LEVEL_STEP = 50;
export const levelFor = (coins) => Math.min(999, Math.floor(Math.sqrt(Math.max(0, coins) / LEVEL_STEP)));

// A frame around the avatar: king or queen (set by an admin), vip (set by an admin, or any active
// VIP member without one), or null. The app adds a purple ring from level 30 by itself.
export const FRAMES = Object.freeze(['king', 'queen', 'vip']);
export const frameOf = (u, now = new Date()) => u.frame || (isVipActive(u, now) ? 'vip' : null);

// users.languages is a JSON list, e.g. ["Hindi","English"].
export function languagesOf(u) {
  if (!u.languages) return [];
  try {
    const v = JSON.parse(u.languages);
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

// The current Terms version, kept up to date by services/legal.js (it imports this file, so it
// tells us instead of being imported here).
let currentTermsVersion = 1;
export const setCurrentTermsVersion = (v) => {
  currentTermsVersion = v;
};

// The full account. Only ever sent to its owner.
export function account(u) {
  return {
    id: toId('usr', u.id),
    countryIso: u.country_iso,
    dialCode: u.dial_code,
    phone: u.phone,
    displayName: u.display_name,
    bio: u.bio,
    avatarUrl: mediaUrl(u.avatar_url),
    gender: u.gender ?? null,
    ageConfirmed: !!u.age_confirmed,
    ageConfirmedAt: iso(u.age_confirmed_at),
    status: u.status,
    isVip: isVipActive(u),
    vipExpiresAt: iso(u.vip_expires_at),
    hostVerification: u.host_verification,
    availability: u.availability,
    coinBalance: u.coin_balance,
    level: u.level ?? 0,
    frame: frameOf(u),
    languages: languagesOf(u),
    termsAcceptedVersion: u.terms_version ?? null,
    termsAcceptedAt: iso(u.terms_accepted_at),
    // true: show the Terms again and call POST /me/terms-acceptance (new version, or never accepted).
    mustAcceptTerms: (u.terms_version ?? 0) < currentTermsVersion,
    createdAt: iso(u.created_at),
    updatedAt: iso(u.updated_at),
  };
}

// What other people see. No phone, no balance.
export function peer(u, { withAvailability = false } = {}) {
  const o = {
    id: toId('usr', u.id),
    displayName: u.display_name,
    avatarUrl: mediaUrl(u.avatar_url),
    isVip: isVipActive(u),
    level: u.level ?? 0,
    frame: frameOf(u),
  };
  if (withAvailability) o.availability = u.availability;
  return o;
}

// rating: the average of call ratings to one decimal, or null before the first one ("New").
export const ratingOf = (u) => (u.rating_count > 0 ? Math.round((u.rating_sum / u.rating_count) * 10) / 10 : null);

// The host fields every host object carries (list, profile, match offer, call peer), except media.
export function hostFields(u) {
  return {
    rating: ratingOf(u),
    ratingCount: u.rating_count ?? 0,
    hostApprovedAt: iso(u.host_approved_at),
    popularityScore: Number(u.popularity_score ?? 0),
    level: u.level ?? 0,
    languages: languagesOf(u),
    isBoosted: !!u.is_boosted,
    frame: frameOf(u),
  };
}

// Approved gallery photos (main first) and cover video. See approvedMedia() in hostMedia.js.
export const NO_MEDIA = Object.freeze({ photos: [], coverVideoUrl: null, coverThumbUrl: null });

// A host in the host list. isFavorite is for the person asking.
// age comes from the host's application (see hostAges in hosts.js); media from approvedMedia().
export function hostItem(u, { isFavorite = false, age = null, media = NO_MEDIA } = {}) {
  return {
    id: toId('usr', u.id),
    displayName: u.display_name,
    bio: u.bio,
    avatarUrl: mediaUrl(u.avatar_url),
    gender: u.gender ?? null,
    age: age ?? null,
    countryIso: u.country_iso,
    availability: u.availability,
    isVip: isVipActive(u),
    isHost: u.host_verification === 'approved',
    isFavorite: !!isFavorite,
    ...hostFields(u),
    photos: media.photos,
    coverVideoUrl: media.coverVideoUrl,
    coverThumbUrl: media.coverThumbUrl,
  };
}

export async function loadUsers(q, ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const rows = await (q ?? db)('users').whereIn('id', unique);
  return new Map(rows.map((u) => [u.id, u]));
}
