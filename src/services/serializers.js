import { db } from '../db/knex.js';
import { toId } from '../lib/ids.js';
import { mediaUrl } from '../lib/files.js';

export const iso = (d) => (d ? new Date(d).toISOString() : null);

export const isVipActive = (u, now = new Date()) => !!u.vip_expires_at && new Date(u.vip_expires_at) > now;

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
    ageConfirmed: !!u.age_confirmed,
    status: u.status,
    isVip: isVipActive(u),
    vipExpiresAt: iso(u.vip_expires_at),
    hostVerification: u.host_verification,
    availability: u.availability,
    coinBalance: u.coin_balance,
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

export function hostItem(u) {
  return {
    id: toId('usr', u.id),
    displayName: u.display_name,
    bio: u.bio,
    avatarUrl: mediaUrl(u.avatar_url),
    availability: u.availability,
    isVip: isVipActive(u),
    isHost: u.host_verification === 'approved',
  };
}

export async function loadUsers(q, ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const rows = await (q ?? db)('users').whereIn('id', unique);
  return new Map(rows.map((u) => [u.id, u]));
}
