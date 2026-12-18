import { db } from '../db/knex.js';
import { toId } from '../lib/ids.js';
import { mediaUrl } from '../lib/files.js';

export const iso = (d) => (d ? new Date(d).toISOString() : null);

export const isVipActive = (u, now = new Date()) => !!u.vip_expires_at && new Date(u.vip_expires_at) > now;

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
  };
  if (withAvailability) o.availability = u.availability;
  return o;
}

// A host in the host list. isFavorite is for the person asking.
// age comes from the host's application (see hostAges in hosts.js).
export function hostItem(u, { isFavorite = false, age = null } = {}) {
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
  };
}

export async function loadUsers(q, ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const rows = await (q ?? db)('users').whereIn('id', unique);
  return new Map(rows.map((u) => [u.id, u]));
}
