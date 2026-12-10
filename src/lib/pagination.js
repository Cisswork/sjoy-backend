import { validation } from './errors.js';

export function encodeCursor(obj) {
  return Buffer.from(JSON.stringify(obj)).toString('base64url');
}

function decodeCursor(s) {
  try {
    const v = JSON.parse(Buffer.from(String(s), 'base64url').toString('utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

// Reads ?cursor=&limit= . Empty cursor = first page.
export function pageParams(query, { defaultLimit = 20, maxLimit = 50 } = {}) {
  let limit = defaultLimit;
  if (query.limit !== undefined && query.limit !== '') {
    const n = Number(query.limit);
    if (!Number.isInteger(n) || n < 1 || n > maxLimit) throw validation(`limit must be between 1 and ${maxLimit}`);
    limit = n;
  }
  let cursor = null;
  if (query.cursor !== undefined && query.cursor !== '') {
    cursor = decodeCursor(query.cursor);
    if (!cursor) throw validation('Invalid cursor');
  }
  return { limit, cursor };
}

// For lists ordered by id DESC.
export function cursorId(cursor) {
  if (!cursor) return null;
  if (!Number.isSafeInteger(cursor.id) || cursor.id < 1) throw validation('Invalid cursor');
  return cursor.id;
}

// rows must be fetched with limit + 1.
export function finishPage(rows, limit, cursorOf) {
  const more = rows.length > limit;
  const items = more ? rows.slice(0, limit) : rows;
  return { items, nextCursor: more ? encodeCursor(cursorOf(items[items.length - 1])) : null };
}
