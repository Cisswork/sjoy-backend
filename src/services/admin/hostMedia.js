// Host media review (panel: Host media). Hosts' photos and cover videos wait here; only approved
// ones show in the app. A rejection sends the host a push with the reason (media.rejected).
// Approving a cover video removes the host's earlier approved video (one video per host).
import { db } from '../../db/knex.js';
import { notFound, validation, invalidState } from '../../lib/errors.js';
import { z, parse } from '../../lib/validate.js';
import { parseId, toId, PREFIX } from '../../lib/ids.js';
import { withTx } from '../../lib/tx.js';
import { iso } from '../serializers.js';
import { serializeMedia, removeFiles } from '../hostMedia.js';
import { notifyUser } from '../notifications.js';
import { audit } from './audit.js';
import { adminUser } from './serializers.js';
import { offsetPage, pageResult } from './paging.js';

const STATUSES = Object.freeze(['pending', 'approved', 'rejected']);
const KINDS = Object.freeze(['photo', 'video']);

const adminMedia = (m, host) => ({
  ...serializeMedia(m),
  reviewedAt: iso(m.reviewed_at),
  host: host ? { id: toId(PREFIX.user, host.id), displayName: host.display_name, avatarUrl: adminUser(host).avatarUrl, status: host.status } : null,
});

function mediaIdParam(value) {
  const id = parseId(PREFIX.media, value);
  if (!id) throw notFound('Media not found');
  return id;
}

// GET /admin/host-media?status=pending|approved|rejected|all&kind=photo|video&hostId=&page=&limit=
// Pending comes oldest first (a queue); the rest newest first.
export async function listHostMedia(query) {
  const { page, limit, offset } = offsetPage(query, { defaultLimit: 24 });
  const status = query.status || 'pending';
  if (status !== 'all' && !STATUSES.includes(status)) throw validation('status must be pending, approved, rejected or all');
  const q = db('host_media as m').join('users as u', 'u.id', 'm.user_id').whereNot('u.status', 'deleted');
  if (status !== 'all') q.where('m.status', status);
  if (query.kind) {
    if (!KINDS.includes(query.kind)) throw validation('kind must be photo or video');
    q.where('m.kind', query.kind);
  }
  if (query.hostId) {
    const hostId = parseId(PREFIX.user, query.hostId);
    if (!hostId) throw validation('hostId is invalid');
    q.where('m.user_id', hostId);
  }
  const [{ total }] = await q.clone().count({ total: '*' });
  const rows = await q
    .select('m.*', 'u.display_name', 'u.avatar_url', 'u.status as user_status')
    .orderBy([{ column: 'm.id', order: status === 'pending' ? 'asc' : 'desc' }])
    .limit(limit)
    .offset(offset);
  const items = rows.map((r) => adminMedia(r, { id: r.user_id, display_name: r.display_name, avatar_url: r.avatar_url, status: r.user_status }));
  return pageResult(items, { page, limit, total });
}

// Every item of one host (host page in the panel).
export async function hostMediaOf(userId) {
  const rows = await db('host_media').where({ user_id: userId }).orderByRaw("kind = 'video'").orderBy([{ column: 'sort_order' }, { column: 'id' }]);
  return rows.map((m) => adminMedia(m, null));
}

async function lockedMedia(trx, id) {
  const m = await trx('host_media').where({ id }).forUpdate().first();
  if (!m) throw notFound('Media not found');
  return m;
}

// POST /admin/host-media/:id/approve
export async function approveMedia(ctx, idParam) {
  const id = mediaIdParam(idParam);
  const replaced = await withTx(async (trx) => {
    const m = await lockedMedia(trx, id);
    if (m.status === 'approved') throw invalidState('This is already approved');
    const now = new Date();
    await trx('host_media').where({ id }).update({ status: 'approved', reject_reason: null, reviewed_at: now, reviewed_by: ctx.admin?.id ?? null });
    let old = [];
    if (m.kind === 'video') {
      old = await trx('host_media').where({ user_id: m.user_id, kind: 'video', status: 'approved' }).whereNot('id', id);
      if (old.length) await trx('host_media').whereIn('id', old.map((o) => o.id)).del();
    }
    await audit(trx, ctx, 'media.approve', {
      targetType: 'media',
      targetId: id,
      details: { host: toId(PREFIX.user, m.user_id), kind: m.kind, ...(old.length ? { replaced: old.map((o) => toId(PREFIX.media, o.id)) } : {}) },
    });
    return old;
  });
  await removeFiles(replaced);
  return { item: await one(id) };
}

const rejectSchema = z.object({
  reason: z.string('reason is required').trim().min(3, 'Write a reason (at least 3 characters)').max(200, 'reason can be at most 200 characters'),
});

// POST /admin/host-media/:id/reject { reason }. The host sees the reason and gets a push.
// A rejected item stays (with its reason) until the host deletes it; it does not count toward the limit.
export async function rejectMedia(ctx, idParam, body) {
  const id = mediaIdParam(idParam);
  const { reason } = parse(rejectSchema, body);
  const m = await withTx(async (trx) => {
    const row = await lockedMedia(trx, id);
    if (row.status === 'rejected') throw invalidState('This is already rejected');
    await trx('host_media').where({ id }).update({ status: 'rejected', reject_reason: reason, reviewed_at: new Date(), reviewed_by: ctx.admin?.id ?? null });
    await audit(trx, ctx, 'media.reject', { targetType: 'media', targetId: id, details: { host: toId(PREFIX.user, row.user_id), kind: row.kind, reason } });
    return row;
  });
  const what = m.kind === 'video' ? 'cover video' : 'photo';
  await notifyUser(m.user_id, {
    title: `Your ${what} was not approved`,
    body: reason,
    data: { type: 'media.rejected', mediaId: toId(PREFIX.media, id), kind: m.kind },
  }).catch((err) => console.error('[media.rejected push]', err.message));
  return { item: await one(id) };
}

async function one(id) {
  const m = await db('host_media').where({ id }).first();
  const host = await db('users').where({ id: m.user_id }).first();
  return adminMedia(m, host);
}

// Counts for the sidebar badge and the page tabs.
export async function hostMediaCounts() {
  const rows = await db('host_media as m').join('users as u', 'u.id', 'm.user_id').whereNot('u.status', 'deleted').groupBy('m.status').select('m.status').count({ n: '*' });
  return Object.fromEntries(STATUSES.map((s) => [s, Number(rows.find((r) => r.status === s)?.n ?? 0)]));
}
