import { ageNotConfirmed, profileIncomplete } from './errors.js';

// Calls, match, room join and gifts need age confirmation and a display name.
export function requireReady(user, { needName = true } = {}) {
  if (!user.age_confirmed) throw ageNotConfirmed();
  if (needName && !user.display_name?.trim()) throw profileIncomplete();
}

export function requireName(user) {
  if (!user.display_name?.trim()) throw profileIncomplete();
}
