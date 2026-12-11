import { validation } from '../../lib/errors.js';

// Admin lists use page numbers and a total (the panel shows "Page 2 of 9"), not cursors.
export function offsetPage(query, { defaultLimit = 25, maxLimit = 100 } = {}) {
  const read = (name, fallback, max) => {
    const raw = query[name];
    if (raw === undefined || raw === '') return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || (max && n > max)) {
      throw validation(max ? `${name} must be between 1 and ${max}` : `${name} must be 1 or more`);
    }
    return n;
  };
  const limit = read('limit', defaultLimit, maxLimit);
  const page = read('page', 1, 100000);
  return { page, limit, offset: (page - 1) * limit };
}

export const pageResult = (items, { page, limit, total }) => ({
  items,
  page,
  limit,
  total: Number(total),
  pages: Math.max(1, Math.ceil(Number(total) / limit)),
});

// For LIKE searches: % and _ in the user's text are matched literally.
export const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
