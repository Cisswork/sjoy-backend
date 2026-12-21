// Which admin role may do what. The panel hides what a role cannot do; the API enforces it.
export const ROLES = Object.freeze(['super_admin', 'finance', 'moderator', 'support']);

export const ROLE_LABELS = Object.freeze({
  super_admin: 'Super Admin',
  finance: 'Finance',
  moderator: 'Moderator',
  support: 'Support',
});

const ALL = ROLES;

const PERMISSIONS = Object.freeze({
  'dashboard.view': ALL,
  'users.view': ALL,
  'users.status': ['super_admin', 'moderator'],
  'hosts.view': ALL,
  'hosts.review': ['super_admin', 'moderator'],
  // Boosting a host up the For you and Popular lists.
  'hosts.boost': ['super_admin', 'moderator'],
  // Identity and age-proof files. Every view is written to the audit log.
  'kyc.documents': ['super_admin', 'moderator'],
  'audit.view': ['super_admin'],
  // Support can see payouts and orders to answer "where is my money" questions.
  'payouts.view': ['super_admin', 'finance', 'support'],
  // Settling payouts, and the bank / UPI details they are sent to. Viewing those is audited.
  'payouts.manage': ['super_admin', 'finance'],
  'payments.view': ['super_admin', 'finance', 'support'],
  // Call rates, host share, VIP, room fee, coin packages and gifts.
  'settings.view': ['super_admin', 'finance'],
  'settings.edit': ['super_admin'],
  'admins.manage': ['super_admin'],
  'reports.view': ALL,
  // Closing reports and acting on them (warn, suspend, block), and reading the chat a report
  // points to. Every chat view is written to the audit log.
  'reports.review': ['super_admin', 'moderator'],
  // Calls and voice rooms happening now; ending one.
  'live.view': ALL,
  'live.end': ['super_admin', 'moderator'],
  // Adding or removing a user's coins by hand (refunds, fixing mistakes).
  'coins.adjust': ['super_admin', 'finance'],
  // Turning a user's VIP membership on (free days) or off by hand.
  'vip.manage': ['super_admin', 'finance'],
  // Giving a user a picture frame (king, queen, vip) or taking it away.
  'users.frame': ['super_admin', 'finance'],
  // Making a live voice room free or paid (at the one standard entry fee).
  'rooms.entry': ['super_admin', 'moderator'],
  // Terms, Privacy Policy, Community Guidelines, Host Agreement and Delete Account pages.
  'legal.view': ALL,
  'legal.edit': ['super_admin'],
  // Help & Support tickets: read, reply, close and reopen.
  'support.view': ALL,
  'support.reply': ALL,
  // Sending a notification (subject and message) to chosen accounts or to a group, and the list of sent ones.
  'notifications.send': ['super_admin', 'support'],
});

export const PERMISSION_NAMES = Object.freeze(Object.keys(PERMISSIONS));

export const can = (role, permission) => !!PERMISSIONS[permission]?.includes(role);

export const permissionsOf = (role) => PERMISSION_NAMES.filter((p) => can(role, p));

export function rolesFor(permission) {
  const roles = PERMISSIONS[permission];
  if (!roles) throw new Error(`Unknown permission ${permission}`);
  return roles;
}
