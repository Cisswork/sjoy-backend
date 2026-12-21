// Public ids are "<prefix>_<number>", e.g. usr_1. The database keeps the number.
export const PREFIX = Object.freeze({
  user: 'usr',
  conversation: 'cnv',
  message: 'msg',
  call: 'call',
  offer: 'off',
  room: 'room',
  gift: 'gft',
  package: 'pkg',
  order: 'ord',
  ledger: 'led',
  payout: 'pay',
  report: 'rpt',
  verification: 'kyc',
  admin: 'adm',
  audit: 'aud',
  notification: 'ntf',
  ticket: 'tkt',
  supportMessage: 'tmsg',
  broadcast: 'bc',
  media: 'med',
  banner: 'bnr',
  roomMessage: 'rmsg',
});

export function toId(prefix, n) {
  return n === null || n === undefined ? null : `${prefix}_${n}`;
}

// Returns the number, or null when the value is not "<prefix>_<digits>".
export function parseId(prefix, value) {
  if (typeof value !== 'string') return null;
  if (!value.startsWith(`${prefix}_`)) return null;
  const digits = value.slice(prefix.length + 1);
  if (!/^[1-9]\d{0,14}$/.test(digits)) return null;
  return Number(digits);
}
