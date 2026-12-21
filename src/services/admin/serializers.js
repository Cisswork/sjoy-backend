// What the admin panel sees. Unlike the app serializers these include phone numbers,
// balances and internal fields, so never send them to the apps.
import { toId, PREFIX } from '../../lib/ids.js';
import { mediaUrl } from '../../lib/files.js';
import { iso, isVipActive, ratingOf, languagesOf } from '../serializers.js';

// A deleted account frees its number, so the panel shows the number it had (deleted_phone).
// 180 days after the deletion the number is removed (eraseDeletedAccounts): then null.
export function adminPhone(u) {
  if (u.status !== 'deleted') return u.phone;
  if (u.deleted_phone) return u.deleted_phone;
  return String(u.phone ?? '').startsWith('x') ? null : u.phone;
}

export function adminUser(u) {
  return {
    id: toId(PREFIX.user, u.id),
    displayName: u.display_name,
    avatarUrl: mediaUrl(u.avatar_url),
    countryIso: u.country_iso,
    dialCode: u.dial_code,
    phone: adminPhone(u),
    status: u.status,
    deletedAt: iso(u.deleted_at),
    // When the kept data (number, chats, KYC files, payout details, tickets) was erased, 180 days later.
    erasedAt: iso(u.erased_at),
    isVip: isVipActive(u),
    vipExpiresAt: iso(u.vip_expires_at),
    hostVerification: u.host_verification,
    availability: u.availability,
    coinBalance: u.coin_balance,
    earningsBalance: u.earnings_balance,
    // Level from lifetime coins spent + earned (updated every 15 minutes).
    level: u.level ?? 0,
    // Set by an admin (king, queen, vip), or null. A VIP member without one shows the vip frame in the app.
    frame: u.frame ?? null,
    // Host ranking: average call rating (null before the first), Popular score, admin boost.
    rating: ratingOf(u),
    ratingCount: u.rating_count ?? 0,
    popularityScore: Number(u.popularity_score ?? 0),
    isBoosted: !!u.is_boosted,
    boost: u.boost ?? 0,
    hostApprovedAt: iso(u.host_approved_at),
    createdAt: iso(u.created_at),
  };
}

export function adminUserDetail(u) {
  return {
    ...adminUser(u),
    bio: u.bio,
    gender: u.gender ?? null,
    languages: languagesOf(u),
    ageConfirmed: !!u.age_confirmed,
    ageConfirmedAt: iso(u.age_confirmed_at),
    hostOnlinePref: !!u.host_online_pref,
    termsVersion: u.terms_version ?? null,
    termsAcceptedAt: iso(u.terms_accepted_at),
    hostAgreementVersion: u.host_agreement_version ?? null,
    hostAgreementAcceptedAt: iso(u.host_agreement_accepted_at),
    updatedAt: iso(u.updated_at),
  };
}

export const userRef = (id, users) => ({ id: toId(PREFIX.user, id), displayName: users.get(id)?.display_name ?? '' });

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

// A call with both sides, for the live list and report evidence.
export function adminCallSummary(c, users) {
  return {
    id: toId(PREFIX.call, c.id),
    type: c.type,
    source: c.source,
    status: c.status,
    endReason: c.end_reason,
    caller: userRef(c.caller_id, users),
    callee: userRef(c.callee_id, users),
    ratePerMinute: c.rate_per_minute,
    minutesCharged: c.minutes_charged,
    coinsCharged: c.coins_charged,
    hostEarned: c.host_earned,
    durationSeconds: seconds(c.started_at, c.ended_at),
    createdAt: iso(c.created_at),
    startedAt: iso(c.started_at),
    endedAt: iso(c.ended_at),
  };
}

export function adminRoom(r, users, listenerCount) {
  return {
    id: toId(PREFIX.room, r.id),
    name: r.name,
    status: r.status,
    isPaid: !!r.is_paid,
    host: userRef(r.host_id, users),
    notice: r.notice || null,
    listenerCount,
    durationSeconds: seconds(r.created_at, r.ended_at),
    createdAt: iso(r.created_at),
    endedAt: iso(r.ended_at),
  };
}

const REF_PREFIX = Object.freeze({
  order: PREFIX.order,
  call: PREFIX.call,
  payout: PREFIX.payout,
  room_join: null,
  gift_send: null,
  adjustment: null,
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
    // Coins added or removed by an admin: why, and who (only in the wallet ledger).
    adjustment:
      l.ref_type === 'adjustment' && l.adj_reason !== undefined
        ? { reason: l.adj_reason, admin: l.adj_admin_id ? { id: toId(PREFIX.admin, l.adj_admin_id), name: l.adj_admin_name } : null }
        : null,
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
    subject: r.subject_user_id ? userRef(r.subject_user_id, users) : null,
    contextType: r.context_type,
    contextId: toId(CONTEXT_PREFIX[r.context_type], r.context_id),
    reason: r.reason,
    details: r.details,
    status: r.status,
    outcome: r.outcome ?? null,
    adminNote: r.admin_note ?? null,
    reviewedBy: r.reviewed_by ? { id: toId(PREFIX.admin, r.reviewed_by), name: r.reviewer_name ?? null, email: r.reviewer_email ?? null } : null,
    reviewedAt: iso(r.reviewed_at),
    createdAt: iso(r.created_at),
  };
}
