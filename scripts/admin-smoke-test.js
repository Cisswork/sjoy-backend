// End-to-end check of the admin panel API (/v1/admin) against a running dev server.
//   npm start            (NODE_ENV=development with dev routes, like npm run smoke)
//   npm run smoke:admin
// Uses the same .env as the server: it creates throwaway admins straight in the database,
// app accounts through the API, and disables the admins at the end. Never run against production.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env'), quiet: true });

const { db } = await import('../src/db/knex.js');
const { hashPassword } = await import('../src/lib/password.js');

const BASE = process.env.SMOKE_BASE_URL ?? `http://localhost:${process.env.PORT ?? 3115}`;
const DEV_KEY = process.env.DEV_ROUTES_KEY;
const OTP = process.env.OTP_DEV_CODE;
const RUN = Math.random().toString(36).slice(2, 8);

let passed = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  }
}
const section = (s) => console.log(`\n# ${s}`);

async function api(method, p, { token, body, form, dev, raw } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (dev) headers['x-dev-key'] = DEV_KEY;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}/v1${p}`, { method, headers, body: payload });
  if (raw) return { status: res.status, headers: res.headers, buf: Buffer.from(await res.arrayBuffer()) };
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, body: json };
}
const code = (r) => r.body?.error?.code;
const adminApi = (token) => ({
  token,
  get: (p) => api('GET', `/admin${p}`, { token }),
  post: (p, body = {}) => api('POST', `/admin${p}`, { token, body }),
});

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const fileForm = (fields, files) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, String(v));
  for (const [k, [buf, name, type]] of Object.entries(files)) f.append(k, new Blob([buf], { type }), name);
  return f;
};
const randPhone = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

async function appLogin(name) {
  const p = { countryIso: 'IN', dialCode: '91', phone: randPhone() };
  await api('POST', '/auth/otp/send', { body: p });
  const v = await api('POST', '/auth/otp/verify', { body: { ...p, code: OTP } });
  if (v.status !== 200) throw new Error(`app login failed ${JSON.stringify(v.body)}`);
  const u = { token: v.body.accessToken, id: v.body.account.id, phone: p.phone };
  await api('PATCH', '/me', { token: u.token, body: { displayName: name } });
  await api('POST', '/me/age-confirmation', { token: u.token, body: { confirmed: true } });
  return u;
}

const created = [];
async function makeAdmin(role, password) {
  const email = `smoke-${role}-${RUN}@test.local`;
  const now = new Date();
  const [id] = await db('admins').insert({
    email,
    name: `Smoke ${role}`,
    role,
    password_hash: await hashPassword(password),
    created_at: now,
    updated_at: now,
  });
  created.push(id);
  return { id, email, password };
}
async function adminLogin(a) {
  const r = await api('POST', '/admin/auth/login', { body: { email: a.email, password: a.password } });
  if (r.status !== 200) throw new Error(`admin login failed ${JSON.stringify(r.body)}`);
  return r.body.token;
}

async function main() {
  if (!DEV_KEY || !OTP) throw new Error('Needs a dev server (OTP_DEV_CODE and DEV_ROUTES_KEY in .env)');
  const PW = 'Smoke-test-pass-1';
  const superA = await makeAdmin('super_admin', PW);
  const supportA = await makeAdmin('support', PW);
  const modA = await makeAdmin('moderator', PW);
  const lockA = await makeAdmin('finance', PW);

  section('Login');
  check('wrong password -> 401 INVALID_CREDENTIALS', code(await api('POST', '/admin/auth/login', { body: { email: superA.email, password: 'nope-nope-nope' } })) === 'INVALID_CREDENTIALS');
  check('unknown email -> same error', code(await api('POST', '/admin/auth/login', { body: { email: `nobody-${RUN}@test.local`, password: PW } })) === 'INVALID_CREDENTIALS');
  check('missing password -> 400', code(await api('POST', '/admin/auth/login', { body: { email: superA.email } })) === 'VALIDATION');
  const login = await api('POST', '/admin/auth/login', { body: { email: `  ${superA.email.toUpperCase()} `, password: PW } });
  check('login (email any case)', login.status === 200 && login.body.token?.startsWith('sjadm_') && login.body.admin.role === 'super_admin', login.body);
  check('login returns permissions', login.body.permissions?.includes('audit.view'), login.body.permissions);
  const SA = adminApi(login.body.token);
  const meR = await SA.get('/auth/me');
  check('me', meR.status === 200 && meR.body.admin.email === superA.email && meR.body.session.idleMinutes === 120, meR.body);
  check('no token -> 401', (await api('GET', '/admin/auth/me')).status === 401);
  check('junk token -> 401', (await api('GET', '/admin/auth/me', { token: 'sjadm_junk' })).status === 401);
  const appUser = await appLogin('Smoke User');
  check('app token on admin API -> 401', (await api('GET', '/admin/dashboard', { token: appUser.token })).status === 401);
  check('admin token on app API -> 401', (await api('GET', '/me', { token: login.body.token })).status === 401);

  // 8 wrong guesses at once: only 5 are checked, the rest are locked out.
  const guesses = await Promise.all(
    Array.from({ length: 8 }, () => api('POST', '/admin/auth/login', { body: { email: lockA.email, password: 'wrong-wrong-wrong' } })),
  );
  const wrong = guesses.filter((g) => code(g) === 'INVALID_CREDENTIALS').length;
  const locked = guesses.filter((g) => code(g) === 'TOO_MANY_REQUESTS').length;
  check('parallel guesses: 5 checked, rest locked', wrong === 5 && locked === 3, { wrong, locked });
  check('locked: right password also 429', code(await api('POST', '/admin/auth/login', { body: { email: lockA.email, password: PW } })) === 'TOO_MANY_REQUESTS');
  await db('admins').where({ id: lockA.id }).update({ locked_until: new Date(Date.now() - 1000) });
  check('lock expired: login works again', (await api('POST', '/admin/auth/login', { body: { email: lockA.email, password: PW } })).status === 200);

  section('Test data (app side)');
  const H = await appLogin('Smoke Host');
  const U = await appLogin('Smoke Caller');
  const apply = await api('POST', '/host/verification', {
    token: H.token,
    form: fileForm({ age: 24, fullName: 'Smoke Host Real' }, { identity: [PNG, 'id.png', 'image/png'], ageProof: [PDF, 'p.pdf', 'application/pdf'] }),
  });
  check('host applied', apply.body.status === 'pending', apply.body);

  section('Permissions');
  const SUP = adminApi(await adminLogin(supportA));
  const MOD = adminApi(await adminLogin(modA));
  check('support: dashboard ok', (await SUP.get('/dashboard')).status === 200);
  check('support: users list ok', (await SUP.get('/users')).status === 200);
  check('support: cannot change status', code(await SUP.post(`/users/${U.id}/status`, { status: 'suspended', reason: 'test' })) === 'FORBIDDEN');
  check('support: cannot approve host', code(await SUP.post(`/hosts/${H.id}/approve`)) === 'FORBIDDEN');
  check('support: no audit log', code(await SUP.get('/audit-logs')) === 'FORBIDDEN');
  const supHost = await SUP.get(`/hosts/${H.id}`);
  check('support: host detail without documents', supHost.status === 200 && supHost.body.application.documents === null, supHost.body);
  const kycId = supHost.body.application.id;
  check('support: document -> 403', (await api('GET', `/admin/hosts/${H.id}/kyc/${kycId}/identity`, { token: SUP.token })).status === 403);
  check('moderator: no audit log', code(await MOD.get('/audit-logs')) === 'FORBIDDEN');

  section('Hosts and KYC');
  const queue = await SA.get('/hosts?verification=pending&limit=100');
  check('pending queue has the applicant', queue.body.items?.some((h) => h.id === H.id && h.application.fullName === 'Smoke Host Real'), queue.body);
  const times = queue.body.items.map((h) => h.application.submittedAt);
  check('pending queue oldest first', times.every((t, i) => i === 0 || times[i - 1] <= t), times);
  check('search by KYC name', (await SA.get(`/hosts?verification=all&q=${encodeURIComponent('Smoke Host Real')}`)).body.items?.some((h) => h.id === H.id));
  check('bad verification filter -> 400', code(await SA.get('/hosts?verification=maybe')) === 'VALIDATION');
  const hd = await SA.get(`/hosts/${H.id}`);
  check('host detail with documents', hd.body.application?.documents?.length === 2 && hd.body.application.documents[1].fileType === 'pdf', hd.body);
  check('host detail stats', hd.body.stats && hd.body.stats.totalEarned === 0, hd.body.stats);
  const doc = await api('GET', `/admin/hosts/${H.id}/kyc/${kycId}/identity`, { token: SA.token, raw: true });
  check('identity document served', doc.status === 200 && doc.headers.get('content-type') === 'image/png' && doc.buf.equals(PNG), doc.status);
  check('document not cached', doc.headers.get('cache-control') === 'private, no-store');
  const pdf = await api('GET', `/admin/hosts/${H.id}/kyc/${kycId}/age-proof`, { token: MOD.token, raw: true });
  check('moderator: age proof (pdf)', pdf.status === 200 && pdf.headers.get('content-type') === 'application/pdf');
  check('unknown document -> 404', (await api('GET', `/admin/hosts/${H.id}/kyc/${kycId}/selfie`, { token: SA.token })).status === 404);
  check('document of another user -> 404', (await api('GET', `/admin/hosts/${U.id}/kyc/${kycId}/identity`, { token: SA.token })).status === 404);
  check('never-applied user -> 404', (await SA.get(`/hosts/${U.id}`)).status === 404);

  check('reject without reason -> 400', code(await MOD.post(`/hosts/${H.id}/reject`, {})) === 'VALIDATION');
  const rej = await MOD.post(`/hosts/${H.id}/reject`, { reason: 'ID photo is blurry' });
  check('moderator rejects', rej.status === 200 && rej.body.application.status === 'rejected' && rej.body.application.rejectReason === 'ID photo is blurry', rej.body);
  const appSide = await api('GET', '/host/verification', { token: H.token });
  check('app sees the reason', appSide.body.status === 'rejected' && appSide.body.rejectReason === 'ID photo is blurry', appSide.body);
  check('reject again -> 409', code(await MOD.post(`/hosts/${H.id}/reject`, { reason: 'again' })) === 'INVALID_STATE');
  await api('POST', '/host/verification', {
    token: H.token,
    form: fileForm({ age: 24, fullName: 'Smoke Host Real' }, { identity: [PNG, 'id2.png', 'image/png'], ageProof: [PNG, 'p2.png', 'image/png'] }),
  });
  const appr = await SA.post(`/hosts/${H.id}/approve`);
  check('approve', appr.status === 200 && appr.body.application.status === 'approved' && appr.body.history.length === 1, appr.body);
  check('approve again -> 409', code(await SA.post(`/hosts/${H.id}/approve`)) === 'INVALID_STATE');
  check('approved list has host', (await SA.get('/hosts?verification=approved&limit=100')).body.items?.some((h) => h.id === H.id));

  section('More test data');
  await api('PATCH', '/host/availability', { token: H.token, body: { availability: 'online' } });
  const pkgs = await api('GET', '/coin-packages', { token: U.token });
  const order = await api('POST', '/payments/orders', { token: U.token, body: { purpose: 'coins', packageId: pkgs.body.items[0].id } });
  await api('POST', `/dev/payments/orders/${order.body.id}/mark-paid`, { dev: true });
  const call = await api('POST', '/calls', { token: U.token, body: { calleeId: H.id, type: 'voice' } });
  await api('POST', `/calls/${call.body.id}/reject`, { token: H.token });
  const conv = await api('POST', '/conversations', { token: U.token, body: { userId: H.id } });
  const rep = await api('POST', '/reports', { token: U.token, body: { targetType: 'user', targetId: H.id, contextType: 'chat', contextId: conv.body.id, reason: 'Spam or scam', details: 'smoke' } });
  check('test data made', order.status === 200 && call.status === 200 && rep.status === 200, [order.body, call.body, rep.body]);

  section('Users');
  const byPhone = await SA.get(`/users?q=${U.phone.slice(2, 9)}`);
  check('search by phone digits', byPhone.body.items?.some((u) => u.id === U.id), byPhone.body);
  check('search with country code', (await SA.get(`/users?q=${encodeURIComponent(`+91 ${U.phone}`)}`)).body.items?.[0]?.id === U.id);
  check('search by id', (await SA.get(`/users?q=${U.id}`)).body.items?.length === 1);
  check('search by name', (await SA.get('/users?q=Smoke%20Caller&limit=100')).body.items?.some((u) => u.id === U.id));
  check('name search treats % literally', (await SA.get('/users?q=%25%25%25zz')).body.total === 0);
  const hosts = await SA.get('/users?type=host&limit=100');
  check('type=host filter', hosts.body.items?.length > 0 && hosts.body.items.every((u) => u.hostVerification === 'approved'));
  const p1 = await SA.get('/users?limit=2&page=1');
  const p2 = await SA.get('/users?limit=2&page=2');
  check('paging', p1.body.items.length === 2 && p1.body.total >= 4 && p1.body.pages === Math.ceil(p1.body.total / 2) && p2.body.items[0].id !== p1.body.items[0].id, p1.body);
  check('bad page -> 400', code(await SA.get('/users?page=0')) === 'VALIDATION');
  check('bad user id -> 404', (await SA.get('/users/usr_abc')).status === 404);
  const ud = await SA.get(`/users/${U.id}`);
  check('user detail', ud.status === 200 && ud.body.user.phone === U.phone && ud.body.user.coinBalance > 0, ud.body);
  check('user stats', ud.body.stats.coinsPurchased > 0 && ud.body.stats.amountPaidInr > 0 && ud.body.stats.callsMade === 1, ud.body.stats);
  const led = await SA.get(`/users/${U.id}/wallet-ledger`);
  check('wallet ledger tab', led.body.items?.[0]?.type === 'purchase' && led.body.items[0].refId === order.body.id, led.body);
  const calls = await SA.get(`/users/${U.id}/calls`);
  check('calls tab', calls.body.items?.[0]?.id === call.body.id && calls.body.items[0].role === 'caller' && calls.body.items[0].peer.displayName === 'Smoke Host', calls.body);
  check('host sees callee side', (await SA.get(`/users/${H.id}/calls`)).body.items?.[0]?.role === 'callee');
  const pays = await SA.get(`/users/${U.id}/payments`);
  check('payments tab', pays.body.items?.[0]?.id === order.body.id && pays.body.items[0].status === 'paid', pays.body);
  const against = await SA.get(`/users/${H.id}/reports?side=against`);
  check('reports against', against.body.items?.[0]?.reporter.id === U.id && against.body.items[0].contextId === conv.body.id, against.body);
  check('reports filed', (await SA.get(`/users/${U.id}/reports?side=filed`)).body.total === 1);
  check('earnings ledger tab', (await SA.get(`/users/${H.id}/earnings-ledger`)).status === 200);

  section('Suspend and reactivate');
  check('suspend without reason -> 400', code(await MOD.post(`/users/${U.id}/status`, { status: 'suspended' })) === 'VALIDATION');
  check('bad status -> 400', code(await MOD.post(`/users/${U.id}/status`, { status: 'banned', reason: 'x' })) === 'VALIDATION');
  const sus = await MOD.post(`/users/${U.id}/status`, { status: 'suspended', reason: 'Abusive messages' });
  check('moderator suspends', sus.status === 200 && sus.body.user.status === 'suspended' && sus.body.lastStatusChange?.reason === 'Abusive messages', sus.body);
  check('suspended app gets 403', code(await api('GET', '/wallet', { token: U.token })) === 'ACCOUNT_SUSPENDED');
  check('same status again -> 409', code(await MOD.post(`/users/${U.id}/status`, { status: 'suspended', reason: 'again' })) === 'INVALID_STATE');
  const hostSus = await SA.post(`/users/${H.id}/status`, { status: 'blocked', reason: 'Fake profile' });
  check('blocked host goes offline', hostSus.body.user?.availability === 'offline' && hostSus.body.user.hostOnlinePref === false, hostSus.body.user);
  const act = await SA.post(`/users/${U.id}/status`, { status: 'active' });
  check('reactivate without reason', act.status === 200 && act.body.user.status === 'active');
  check('app works again', (await api('GET', '/wallet', { token: U.token })).status === 200);

  section('Dashboard');
  const d7 = await SA.get('/dashboard');
  check('dashboard 7 days', d7.status === 200 && d7.body.series?.length === 7 && d7.body.days === 7, d7.body);
  check('dashboard totals', d7.body.totals.users >= 3 && d7.body.totals.blocked >= 1 && d7.body.period.revenueInr > 0 && d7.body.today.newUsers >= 3, d7.body.totals);
  check('dashboard today = last day', d7.body.today.date === d7.body.series[6].date);
  check('dashboard pending reports', d7.body.pending.reports >= 1, d7.body.pending);
  check('dashboard 30 days', (await SA.get('/dashboard?days=30')).body.series?.length === 30);
  check('dashboard bad days -> 400', code(await SA.get('/dashboard?days=5')) === 'VALIDATION');

  section('Audit log');
  const aud = await SA.get(`/audit-logs?target=${U.id}`);
  const actions = aud.body.items?.map((a) => a.action) ?? [];
  check('status changes logged', actions.filter((a) => a === 'user.status').length === 2, aud.body);
  check('audit has who and reason', aud.body.items?.some((a) => a.admin?.email === modA.email && a.details?.reason === 'Abusive messages'), aud.body.items);
  const hostAud = await SA.get(`/audit-logs?target=${H.id}`);
  check('host review logged', ['host.reject', 'host.approve', 'user.status'].every((a) => hostAud.body.items?.some((x) => x.action === a)), hostAud.body);
  check('document views logged', (await SA.get(`/audit-logs?target=${kycId}&action=kyc.document_view`)).body.total === 2);
  check('logins logged', (await SA.get(`/audit-logs?action=auth.login&admin=adm_${superA.id}`)).body.total >= 1);
  check('bad target -> 400', code(await SA.get('/audit-logs?target=xyz_1')) === 'VALIDATION');
  check('bad action -> 400', code(await SA.get('/audit-logs?action=nope')) === 'VALIDATION');

  section('Sessions and password');
  const t2 = await adminLogin(superA);
  check('wrong current password -> 400', code(await SA.post('/auth/password', { currentPassword: 'nope', newPassword: 'Another-pass-22' })) === 'VALIDATION');
  check('short new password -> 400', code(await SA.post('/auth/password', { currentPassword: PW, newPassword: 'short' })) === 'VALIDATION');
  const ch = await SA.post('/auth/password', { currentPassword: PW, newPassword: 'Another-pass-22' });
  check('change password', ch.status === 200, ch.body);
  check('this session still works', (await SA.get('/auth/me')).status === 200);
  check('other sessions logged out', (await api('GET', '/admin/auth/me', { token: t2 })).status === 401);
  check('old password fails', code(await api('POST', '/admin/auth/login', { body: { email: superA.email, password: PW } })) === 'INVALID_CREDENTIALS');
  const t3 = await adminLogin({ ...superA, password: 'Another-pass-22' });
  check('new password works', !!t3);

  await db('admin_sessions').where({ admin_id: superA.id }).update({ last_used_at: new Date(Date.now() - 3 * 3600 * 1000) });
  check('idle 3 h -> 401', (await api('GET', '/admin/auth/me', { token: t3 })).status === 401);
  const t4 = await adminLogin({ ...superA, password: 'Another-pass-22' });
  check('logout', (await api('POST', '/admin/auth/logout', { token: t4 })).status === 200);
  check('token dead after logout', (await api('GET', '/admin/auth/me', { token: t4 })).status === 401);

  const supToken = SUP.token;
  await db('admins').where({ id: supportA.id }).update({ status: 'disabled' });
  check('disabled admin: token 401', (await api('GET', '/admin/auth/me', { token: supToken })).status === 401);
  check('disabled admin: login 403', code(await api('POST', '/admin/auth/login', { body: { email: supportA.email, password: PW } })) === 'FORBIDDEN');
}

try {
  await main();
} catch (err) {
  failures.push(`crashed: ${err.message}`);
  console.error(err);
} finally {
  if (created.length) await db('admins').whereIn('id', created).update({ status: 'disabled' });
  await db.destroy();
}
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log(failures.map((f) => `  - ${f}`).join('\n'));
  process.exitCode = 1;
}
