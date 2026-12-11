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
  // Identity and age-proof files. Every view is written to the audit log.
  'kyc.documents': ['super_admin', 'moderator'],
  'audit.view': ['super_admin'],
});

export const PERMISSION_NAMES = Object.freeze(Object.keys(PERMISSIONS));

export const can = (role, permission) => !!PERMISSIONS[permission]?.includes(role);

export const permissionsOf = (role) => PERMISSION_NAMES.filter((p) => can(role, p));

export function rolesFor(permission) {
  const roles = PERMISSIONS[permission];
  if (!roles) throw new Error(`Unknown permission ${permission}`);
  return roles;
}
