import { db } from '../../db/knex.js';
import { validation } from '../../lib/errors.js';
import { parseId, toId, PREFIX } from '../../lib/ids.js';
import { mediaUrl } from '../../lib/files.js';
import { adminOrder, adminPhone } from './serializers.js';
import { applyUserSearch, userIdParam } from './users.js';
import { offsetPage, pageResult } from './paging.js';

const STATUSES = Object.freeze(['pending', 'paid', 'failed']);
const PURPOSES = Object.freeze(['coins', 'vip']);

// GET /admin/payments?status=&purpose=&q=&user=&page=&limit=
// q is an ord_ id, a Razorpay order_ or pay_ id, or the buyer's name, phone or usr_ id. paidAmountInr adds up the paid
// orders that match the filters (all pages).
export async function listPayments(query) {
  const { page, limit, offset } = offsetPage(query);
  const q = db('payment_orders as o').join('users as u', 'u.id', 'o.user_id');
  if (query.status) {
    if (!STATUSES.includes(query.status)) throw validation('status must be pending, paid or failed');
    q.where('o.status', query.status);
  }
  if (query.purpose) {
    if (!PURPOSES.includes(query.purpose)) throw validation('purpose must be coins or vip');
    q.where('o.purpose', query.purpose);
  }
  if (query.user) q.where('o.user_id', userIdParam(query.user));
  const term = String(query.q ?? '').trim();
  const orderId = parseId(PREFIX.order, term);
  if (orderId) q.where('o.id', orderId);
  else if (/^order_[A-Za-z0-9]+$/.test(term)) q.where('o.provider_order_id', term);
  else if (/^pay_[A-Za-z0-9]+$/.test(term)) q.where('o.provider_payment_id', term);
  else applyUserSearch(q, query.q);

  const [totals] = await q
    .clone()
    .select(db.raw('COUNT(*) AS total'), db.raw("COALESCE(SUM(CASE WHEN o.status = 'paid' THEN o.amount_inr ELSE 0 END), 0) AS paid"));
  const rows = await q
    .select('o.*', 'u.display_name', 'u.avatar_url', 'u.dial_code', 'u.phone', 'u.deleted_phone', 'u.status as user_status')
    .orderBy('o.id', 'desc')
    .limit(limit)
    .offset(offset);
  const items = rows.map((r) => ({
    ...adminOrder(r),
    user: {
      id: toId(PREFIX.user, r.user_id),
      displayName: r.display_name,
      avatarUrl: mediaUrl(r.avatar_url),
      dialCode: r.dial_code,
      phone: adminPhone({ status: r.user_status, phone: r.phone, deleted_phone: r.deleted_phone }),
    },
  }));
  return { ...pageResult(items, { page, limit, total: totals.total }), paidAmountInr: Number(totals.paid ?? 0) };
}
