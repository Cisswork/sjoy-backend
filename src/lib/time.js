export const addSeconds = (date, seconds) => new Date(date.getTime() + seconds * 1000);

// Start of "today" and "this month" for a fixed UTC offset (330 = IST), returned as UTC Dates.
export function periodStarts(now, offsetMinutes) {
  const offsetMs = offsetMinutes * 60_000;
  const local = new Date(now.getTime() + offsetMs);
  const day = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const month = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1);
  return { dayStart: new Date(day - offsetMs), monthStart: new Date(month - offsetMs) };
}
