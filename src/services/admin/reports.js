// Reports from the apps: the review queue, the evidence, and what the admin decides.
import { db } from '../../db/knex.js';
import { invalidState, notFound, validation } from '../../lib/errors.js';
import { z, parse } from '../../lib/validate.js';
import { parseId, toId, PREFIX } from '../../lib/ids.js';
import { withTx } from '../../lib/tx.js';
import { signedMediaUrl } from '../../lib/files.js';
import { iso, loadUsers } from '../serializers.js';
import { emitToUser } from '../realtime.js';
import { notifyUser } from '../notifications.js';
import { REPORT_REASONS } from '../reports.js';
import { adminCallSummary, adminReport, adminRoom, adminUser } from './serializers.js';
import { can } from './permissions.js';
import { audit, lastStatusChange } from './audit.js';
import { applyUserSearch, reportRows, reportUsers, setUserStatus, userIdParam } from './users.js';
import { offsetPage, pageResult } from './paging.js';

export const REPORT_OUTCOMES = Object.freeze(['dismissed', 'warned', 'suspended', 'blocked']);
// app: "Report a problem" from the app's Settings (no person, call or room; context settings).
const TARGET_TYPES = Object.freeze(['user', 'call', 'room', 'app']);
const CHAT_MESSAGES = 50;

function reportIdParam(value) {
  const id = parseId(PREFIX.report, value);
  if (!id) throw notFound('Report not found');
  return id;
}

// GET /admin/reports?status=open|closed|all&reason=&targetType=&outcome=&subject=&reporter=&q=&page=&limit=
// Open reports come oldest first (a queue); the rest newest first. q finds an rpt_ id, or the
// person reported by name, phone or usr_ id.
export async function listReports(query) {
  const { page, limit, offset } = offsetPage(query);
  const status = query.status || 'open';
  if (!['open', 'closed', 'all'].includes(status)) throw validation('status must be open, closed or all');
  const q = reportRows().leftJoin('users as s', 's.id', 'r.subject_user_id');
  if (status !== 'all') q.where('r.status', status === 'open' ? 'open' : 'closed');
  if (query.reason) {
    if (!REPORT_REASONS.includes(query.reason)) throw validation('Unknown reason');
    q.where('r.reason', query.reason);
  }
  if (query.targetType) {
    if (!TARGET_TYPES.includes(query.targetType)) throw validation('targetType must be user, call, room or app');
    q.where('r.target_type', query.targetType);
  }
  if (query.outcome) {
    if (!REPORT_OUTCOMES.includes(query.outcome)) throw validation('outcome must be dismissed, warned, suspended or blocked');
    q.where('r.outcome', query.outcome);
  }
  if (query.subject) q.where('r.subject_user_id', userIdParam(query.subject));
  if (query.reporter) q.where('r.reporter_id', userIdParam(query.reporter));
  const reportId = parseId(PREFIX.report, String(query.q ?? '').trim());
  if (reportId) q.where('r.id', reportId);
  else applyUserSearch(q, query.q, { col: 's' });

  const [{ total }] = await q.clone().clearSelect().count({ total: '*' });
  // How many open reports each subject has, so repeat offenders stand out in the queue.
  q.select(
    db.raw("(SELECT COUNT(*) FROM reports o WHERE o.subject_user_id = r.subject_user_id AND o.status = 'open') AS subject_open"),
    's.status as subject_status',
  );
  q.orderBy('r.id', status === 'open' ? 'asc' : 'desc');
  const rows = await q.limit(limit).offset(offset);
  const users = await reportUsers(rows);
  const items = rows.map((r) => ({
    ...adminReport(r, users),
    subjectStatus: r.subject_status ?? null,
    subjectOpenReports: r.subject_user_id ? Number(r.subject_open) : 0,
  }));
  return pageResult(items, { page, limit, total });
}

async function findReport(id) {
  const r = await reportRows().where('r.id', id).first();
  if (!r) throw notFound('Report not found');
  return r;
}

function chatMessage(m) {
  return {
    id: toId(PREFIX.message, m.id),
    senderId: toId(PREFIX.user, m.sender_id),
    type: m.type,
    text: m.type === 'text' ? m.text : null,
    voiceUrl: m.type === 'voice' ? signedMediaUrl(m.voice_file) : null,
    durationSeconds: m.duration_seconds,
    createdAt: iso(m.created_at),
  };
}

// Where it happened: the chat (last messages up to the report), the call, or the room.
async function loadContext(ctx, r) {
  const base = { type: r.context_type, id: null, messages: null, hasOlder: false, call: null, room: null, note: null };
  if (r.context_type === 'chat') {
    base.id = toId(PREFIX.conversation, r.context_id);
    if (!can(ctx.admin.role, 'reports.review')) return { ...base, note: 'Only Super Admin and Moderator can read the chat.' };
    const conv = await db('conversations').where({ id: r.context_id }).first();
    if (!conv) return { ...base, note: 'This chat no longer exists. Chats are erased 180 days after one of the two accounts is deleted.' };
    // The app sends the chat id; only show it when the reporter is really in that chat.
    if (![conv.user_a_id, conv.user_b_id].includes(r.reporter_id)) return { ...base, note: 'The reporter is not in this chat, so it is not shown.' };
    const rows = await db('messages')
      .where({ conversation_id: conv.id })
      .andWhere('created_at', '<=', r.created_at)
      .orderBy('id', 'desc')
      .limit(CHAT_MESSAGES + 1);
    await audit(db, ctx, 'report.chat_view', {
      targetType: 'report',
      targetId: r.id,
      details: { conversation: base.id, messages: Math.min(rows.length, CHAT_MESSAGES) },
    });
    return { ...base, messages: rows.slice(0, CHAT_MESSAGES).reverse().map(chatMessage), hasOlder: rows.length > CHAT_MESSAGES };
  }
  if (r.context_type === 'settings') {
    return { ...base, note: 'Sent from Settings → Report a problem in the app. It is about the app, not a person: read what they wrote.' };
  }
  if (r.context_type === 'call') {
    base.id = toId(PREFIX.call, r.context_id);
    const c = await db('calls').where({ id: r.context_id }).first();
    if (!c) return { ...base, note: 'This call does not exist.' };
    return { ...base, call: adminCallSummary(c, await loadUsers(db, [c.caller_id, c.callee_id])) };
  }
  base.id = toId(PREFIX.room, r.context_id);
  const room = await db('rooms').where({ id: r.context_id }).first();
  if (!room) return { ...base, note: 'This room does not exist.' };
  const listeners = await db('room_participants').where({ room_id: room.id }).whereNull('left_at').count({ n: '*' }).first();
  return { ...base, room: adminRoom(room, await loadUsers(db, [room.host_id]), Number(listeners?.n ?? 0)) };
}

// GET /admin/reports/:id. Chat messages only for roles that review reports; each view is audited.
export async function getReport(ctx, idParam) {
  const id = reportIdParam(idParam);
  const r = await findReport(id);
  const users = await reportUsers([r]);
  const [reporter, subject] = await Promise.all([
    db('users').where({ id: r.reporter_id }).first(),
    r.subject_user_id ? db('users').where({ id: r.subject_user_id }).first() : null,
  ]);
  let subjectStats = null;
  let others = [];
  let statusChange = null;
  if (subject) {
    const [counts, rows, last] = await Promise.all([
      db('reports')
        .where({ subject_user_id: subject.id })
        .select(db.raw('COUNT(*) AS total'), db.raw("SUM(status = 'open') AS open"))
        .first(),
      reportRows().where('r.subject_user_id', subject.id).whereNot('r.id', id).orderBy('r.id', 'desc').limit(10),
      lastStatusChange(subject.id),
    ]);
    subjectStats = { reportsTotal: Number(counts.total), reportsOpen: Number(counts.open ?? 0) };
    const otherUsers = await reportUsers(rows);
    others = rows.map((o) => adminReport(o, otherUsers));
    statusChange = last;
  }
  return {
    report: adminReport(r, users),
    reporter: adminUser(reporter),
    subject: subject ? adminUser(subject) : null,
    subjectStats,
    lastStatusChange: statusChange,
    context: await loadContext(ctx, r),
    otherReports: others,
  };
}

const reviewSchema = z.object({
  outcome: z.enum(REPORT_OUTCOMES, 'outcome must be dismissed, warned, suspended or blocked'),
  note: z.string('note must be text').trim().max(500, 'note can be at most 500 characters').optional(),
  message: z.string('message must be text').trim().max(300, 'message can be at most 300 characters').optional(),
  closeOthers: z.boolean('closeOthers must be true or false').optional(),
});

// deleted is above blocked: a deleted account is never given a new status by a report.
const STATUS_RANK = Object.freeze({ active: 0, suspended: 1, blocked: 2, deleted: 3 });

// POST /admin/reports/:id/review
//   dismissed: nothing wrong, just close it.
//   warned:    the person gets `message` (push + account.warning socket event). Never says who reported.
//   suspended / blocked: also changes their account status (ends their calls and rooms, logs them out).
//     A stricter status they already have is kept (a blocked user is not "suspended" by this).
// closeOthers closes their other open reports with the same outcome.
export async function reviewReport(ctx, idParam, body) {
  const id = reportIdParam(idParam);
  const { outcome, note = '', message = '', closeOthers = false } = parse(reviewSchema, body);
  const r = await findReport(id);
  if (r.status !== 'open') throw invalidState('This report is already closed');
  const subjectId = r.subject_user_id;
  if (outcome !== 'dismissed' && !subjectId) throw invalidState('This report has no person to act on; dismiss it instead');
  if (outcome === 'warned' && message.length < 3) throw validation('Write the warning they will see (at least 3 characters)');
  if ((outcome === 'suspended' || outcome === 'blocked') && note.length < 3) {
    throw validation('Write a note (at least 3 characters); it is saved as the reason for the account status');
  }

  let statusChanged = false;
  if (outcome === 'suspended' || outcome === 'blocked') {
    const subject = await db('users').where({ id: subjectId }).first('status');
    if (STATUS_RANK[outcome] > STATUS_RANK[subject.status]) {
      await setUserStatus(ctx, toId(PREFIX.user, subjectId), {
        status: outcome,
        reason: `Report ${toId(PREFIX.report, id)}: ${note}`.slice(0, 500),
      });
      statusChanged = true;
    }
  }

  const now = new Date();
  const closed = await withTx(async (trx) => {
    const patch = { status: 'closed', outcome, admin_note: note || null, reviewed_by: ctx.admin.id, reviewed_at: now };
    const done = await trx('reports').where({ id, status: 'open' }).update(patch);
    if (!done) throw invalidState('This report is already closed');
    await audit(trx, ctx, 'report.review', {
      targetType: 'report',
      targetId: id,
      details: {
        outcome,
        subject: toId(PREFIX.user, subjectId),
        note: note || null,
        message: outcome === 'warned' ? message : null,
        statusChanged,
      },
    });
    let others = [];
    if (closeOthers && subjectId) {
      others = await trx('reports').where({ subject_user_id: subjectId, status: 'open' }).forUpdate().pluck('id');
      if (others.length) {
        await trx('reports').whereIn('id', others).update(patch);
        for (const otherId of others) {
          await audit(trx, ctx, 'report.review', {
            targetType: 'report',
            targetId: otherId,
            details: { outcome, subject: toId(PREFIX.user, subjectId), note: note || null, closedWith: toId(PREFIX.report, id) },
          });
        }
      }
    }
    return [id, ...others];
  });

  if (outcome === 'warned') {
    emitToUser(subjectId, 'account.warning', { message });
    await notifyUser(subjectId, { title: 'Warning from SJoy', body: message, data: { type: 'account.warning' } });
  }
  // Tell each reporter it was looked at (never what happened to the other person).
  const reporters = await db('reports').whereIn('id', closed).distinct().pluck('reporter_id');
  for (const reporterId of reporters) {
    await notifyUser(reporterId, {
      title: 'Report reviewed',
      body: 'Thanks for your report. Our team has reviewed it.',
      data: { type: 'report.reviewed' },
    });
  }

  return {
    report: adminReport(await findReport(id), await reportUsers([r])),
    closedReports: closed.length,
    statusChanged,
  };
}
