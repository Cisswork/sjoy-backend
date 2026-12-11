// What the admin panel sees. Unlike the app serializers these include phone numbers,
// balances and internal fields, so never send them to the apps.
import { toId, PREFIX } from '../../lib/ids.js';
import { mediaUrl } from '../../lib/files.js';
import { iso, isVipActive } from '../serializers.js';

export function adminUser(u) {
  return {
    id: toId(PREFIX.user, u.id),
    displayName: u.display_name,
    avatarUrl: mediaUrl(u.avatar_url),
    countryIso: u.country_iso,
    dialCode: u.dial_code,
    phone: u.phone,
    status: u.status,
    isVip: isVipActive(u),
    vipExpiresAt: iso(u.vip_expires_at),
    hostVerification: u.host_verification,
    availability: u.availability,
    coinBalance: u.coin_balance,
    earningsBalance: u.earnings_balance,
    createdAt: iso(u.created_at),
  };
}

export function adminUserDetail(u) {
  return {
    ...adminUser(u),
    bio: u.bio,
    ageConfirmed: !!u.age_confirmed,
    hostOnlinePref: !!u.host_online_pref,
    updatedAt: iso(u.updated_at),
  };
}

const userRef = (id, users) => ({ id: toId(PREFIX.user, id), displayName: users.get(id)?.display_name ?? '' });

const seconds = (from, to) => (from ? Math.max(0, Math.round(((to ? new Date(to) : new Date()) - new Date(from)) / 1000)) : 0);

// A call seen from one user's side.
export function adminCall(c, userId, users) {
  const isCaller = c.caller_id === userId;
  return {
    id: toId(PREFIX.call, c.id),
    type: c.type,
    source: c.source,
    status: c.status,
    endReason: c.end_reason,
    role: isCaller ? 'caller' : 'callee',
    peer: userRef(isCaller ? c.callee_id : c.caller_id, users),
    ratePerMinute: c.rate_per_minute,
    hostSharePercent: c.host_share_percent,
    minutesCharged: c.minutes_charged,
    coinsCharged: c.coins_charged,
    hostEarned: c.host_earned,
    platformEarned: c.platform_earned,
    durationSeconds: seconds(c.started_at, c.ended_at),
    createdAt: iso(c.created_at),
    startedAt: iso(c.started_at),
    endedAt: iso(c.ended_at),
  };
}

const REF_PREFIX = Object.freeze({
  order: PREFIX.order,
  call: PREFIX.call,
  payout: PREFIX.payout,
  room_join: null,
  gift_send: null,
});
const refId = (type, id) => (REF_PREFIX[type] ? toId(REF_PREFIX[type], id) : String(id));

export function adminLedger(l) {
  return {
    id: toId(PREFIX.ledger, l.id),
    type: l.type,
    direction: l.direction,
    coins: l.coins,
    title: l.title,
    // Earnings rows have no status: they are written only when the money moves.
    status: l.status ?? 'success',
    refType: l.ref_type,
    refId: refId(l.ref_type, l.ref_id),
    createdAt: iso(l.created_at),
  };
}

export function adminOrder(o) {
  return {
    id: toId(PREFIX.order, o.id),
    purpose: o.purpose,
    packageId: toId(PREFIX.package, o.package_id),
    amountInr: o.amount_inr,
    coins: o.coins,
    vipDays: o.vip_days,
    status: o.status,
    provider: o.provider,
    providerOrderId: o.provider_order_id,
    providerPaymentId: o.provider_payment_id,
    createdAt: iso(o.created_at),
    paidAt: iso(o.paid_at),
  };
}

const TARGET_PREFIX = Object.freeze({ user: PREFIX.user, call: PREFIX.call, room: PREFIX.room });
const CONTEXT_PREFIX = Object.freeze({ chat: PREFIX.conversation, call: PREFIX.call, room: PREFIX.room });

export function adminReport(r, users) {
  return {
    id: toId(PREFIX.report, r.id),
    reporter: userRef(r.reporter_id, users),
    targetType: r.target_type,
    targetId: toId(TARGET_PREFIX[r.target_type], r.target_id),
    target: r.target_type === 'user' ? userRef(r.target_id, users) : null,
    contextType: r.context_type,
    contextId: toId(CONTEXT_PREFIX[r.context_type], r.context_id),
    reason: r.reason,
    details: r.details,
    status: r.status,
    createdAt: iso(r.created_at),
  };
}
