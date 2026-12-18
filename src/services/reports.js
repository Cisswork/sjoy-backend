import { db } from '../db/knex.js';
import { validation, notFound } from '../lib/errors.js';
import { z, parse } from '../lib/validate.js';
import { parseId, toId } from '../lib/ids.js';
import { REPORT_REASONS } from './reportReasons.js';

export { REPORT_REASONS };

const TARGET = { user: { prefix: 'usr', table: 'users' }, call: { prefix: 'call', table: 'calls' }, room: { prefix: 'room', table: 'rooms' } };
const CONTEXT = { chat: 'cnv', call: 'call', room: 'room' };

const schema = z.object({
  targetType: z.enum(['user', 'call', 'room', 'app'], 'targetType must be user, call, room or app'),
  targetId: z.string().min(1, 'targetId is required'),
  contextType: z.enum(['chat', 'call', 'room', 'settings'], 'contextType must be chat, call, room or settings'),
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

// "Report a problem" from the app's Settings: about the app, not a person. It goes to the same
// admin queue, with no one to act on. The text is the only content, so it is required.
async function createAppReport(user, input) {
  if (input.targetId !== 'support' || input.contextType !== 'settings' || input.contextId !== 'support') {
    throw validation('A problem report needs targetId "support", contextType "settings" and contextId "support"');
  }
  const details = (input.details ?? '').trim();
  if (details.length < 5) throw validation('Describe the problem (at least 5 characters)');
  const [id] = await db('reports').insert({
    reporter_id: user.id,
    target_type: 'app',
    target_id: null,
    subject_user_id: null,
    context_type: 'settings',
    context_id: null,
    reason: input.reason,
    details,
    status: 'open',
    created_at: new Date(),
  });
  return { id: toId('rpt', id), status: 'open' };
}

// A report never blocks anyone or ends a call. Admin reviews it later.
export async function createReport(user, body) {
  const input = parse(schema, body);
  if (input.targetType === 'app') return createAppReport(user, input);
  if (input.contextType === 'settings') throw validation('contextType settings is only for targetType app');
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
