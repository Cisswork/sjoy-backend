import { db } from '../db/knex.js';
import { validation, notFound } from '../lib/errors.js';
import { z, parse } from '../lib/validate.js';
import { parseId, toId } from '../lib/ids.js';
import { REPORT_REASONS } from './reportReasons.js';

export { REPORT_REASONS };

const TARGET = { user: { prefix: 'usr', table: 'users' }, call: { prefix: 'call', table: 'calls' }, room: { prefix: 'room', table: 'rooms' } };
const CONTEXT = { chat: 'cnv', call: 'call', room: 'room' };

const schema = z.object({
  targetType: z.enum(['user', 'call', 'room'], 'targetType must be user, call or room'),
  targetId: z.string().min(1, 'targetId is required'),
  contextType: z.enum(['chat', 'call', 'room'], 'contextType must be chat, call or room'),
  contextId: z.string().min(1, 'contextId is required'),
  reason: z.enum(REPORT_REASONS, 'Choose a reason from the list'),
  details: z.string().max(1000, 'Details can be at most 1000 characters').optional(),
});

// Who the report is about, for the admin queue: the user, the other side of the call, or the room host.
function subjectOf(targetType, row, reporterId) {
  if (targetType === 'user') return row.id;
  if (targetType === 'call') return row.caller_id === reporterId ? row.callee_id : row.caller_id;
  return row.host_id;
}

// A report never blocks anyone or ends a call. Admin reviews it later.
export async function createReport(user, body) {
  const input = parse(schema, body);
  const target = TARGET[input.targetType];
  const targetId = parseId(target.prefix, input.targetId);
  if (!targetId) throw validation('targetId is invalid');
  const contextId = parseId(CONTEXT[input.contextType], input.contextId);
  if (!contextId) throw validation('contextId is invalid');
  if (input.targetType === 'user' && targetId === user.id) throw validation('You cannot report yourself');
  const row = await db(target.table).where({ id: targetId }).first();
  if (!row) throw notFound('Reported item not found');

  const [id] = await db('reports').insert({
    reporter_id: user.id,
    target_type: input.targetType,
    target_id: targetId,
    subject_user_id: subjectOf(input.targetType, row, user.id),
    context_type: input.contextType,
    context_id: contextId,
    reason: input.reason,
    details: (input.details ?? '').trim(),
    status: 'open',
    created_at: new Date(),
  });
  return { id: toId('rpt', id), status: 'open' };
}
