// Audit log action names. No imports, so the API docs can load this without a .env.
export const AUDIT_ACTIONS = Object.freeze([
  'auth.login',
  'auth.logout',
  'auth.password_change',
  'user.status',
  'host.approve',
  'host.reject',
  'kyc.document_view',
  'admin.create',
  'admin.password_reset',
  'admin.status',
]);
