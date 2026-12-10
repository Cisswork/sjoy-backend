import { z } from 'zod';
import { validation } from './errors.js';

export { z };

// Parses with zod; the first problem becomes a VALIDATION error.
export function parse(schema, data) {
  const r = schema.safeParse(data ?? {}, { reportInput: true });
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  const field = issue.path.length ? issue.path.join('.') : 'body';
  if (issue.code === 'invalid_type') {
    throw validation(issue.input === undefined || issue.input === null ? `${field} is required` : `${field} is invalid`);
  }
  throw validation(issue.message);
}

// Accepts "91" or 91 for digit fields sent by the app.
export const digitString = (field) =>
  z.preprocess((v) => (typeof v === 'number' ? String(v) : v), z.string({ message: `${field} is required` }));
