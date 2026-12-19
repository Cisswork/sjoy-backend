// End-to-end check of the admin panel API (/v1/admin) against a running dev server.
//   npm start            (NODE_ENV=development with dev routes, like npm run smoke)
//   npm run smoke:admin
// Uses the same .env as the server: it creates throwaway admins straight in the database,
// app accounts through the API, and disables the admins at the end. Never run against production.
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { io } from 'socket.io-client';

dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env'), quiet: true });

const { db } = await import('../src/db/knex.js');
const { hashPassword } = await import('../src/lib/password.js');
const { encryptJson } = await import('../src/lib/secretBox.js');
const { env } = await import('../src/config/env.js');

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
  patch: (p, body = {}) => api('PATCH', `/admin${p}`, { token, body }),
  put: (p, body = {}) => api('PUT', `/admin${p}`, { token, body }),
});
const numId = (publicId) => Number(publicId.split('_')[1]);

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
// AAC (ADTS) audio of about `seconds` seconds, for voice notes.
function adtsAudio(seconds) {
  const frames = Math.round((seconds * 44100) / 1024);
  const len = 17;
  const out = [];
  for (let i = 0; i < frames; i++) {
    out.push(Buffer.from([0xff, 0xf1, 0x50, (1 << 6) | ((len >> 11) & 3), (len >> 3) & 0xff, ((len & 7) << 5) | 0x1f, 0xfc]), Buffer.alloc(10));
  }
  return Buffer.concat(out);
}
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
  const v = await api('POST', '/auth/otp/verify', { body: { ...p, code: OTP, acceptTerms: true } });
  if (v.status !== 200) throw new Error(`app login failed ${JSON.stringify(v.body)}`);
  const u = { token: v.body.accessToken, id: v.body.account.id, phone: p.phone };
  await api('PATCH', '/me', { token: u.token, body: { displayName: name } });
  await api('POST', '/me/age-confirmation', { token: u.token, body: { confirmed: true } });
  return u;
}

const created = [];
async function makeAdmin(role, password, tag = role) {
  const email = `smoke-${tag}-${RUN}@test.local`;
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
  const finA = await makeAdmin('finance', PW, 'payouts');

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
    form: fileForm({ age: 24, fullName: 'Smoke Host Real', gender: 'female', agreementAccepted: 'true' }, { identity: [PNG, 'id.png', 'image/png'], ageProof: [PDF, 'p.pdf', 'application/pdf'] }),
  });
  check('host applied', apply.body.status === 'pending', apply.body);
  await api('PATCH', '/me', { token: H.token, body: { gender: 'female' } });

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
  check('host application shows the Host Agreement accepted', supHost.body.application.agreementVersion >= 1 && !!Date.parse(supHost.body.application.agreementAcceptedAt), supHost.body.application);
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
  check('host detail: gender on application and profile, age confirmed time', hd.body.application?.gender === 'female' && hd.body.user?.gender === 'female' && !!Date.parse(hd.body.user?.ageConfirmedAt), [hd.body.application?.gender, hd.body.user?.gender, hd.body.user?.ageConfirmedAt]);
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
  const sH = connect(H.token);
  await sH.ready;
  const rej = await MOD.post(`/hosts/${H.id}/reject`, { reason: 'ID photo is blurry' });
  check('moderator rejects', rej.status === 200 && rej.body.application.status === 'rejected' && rej.body.application.rejectReason === 'ID photo is blurry', rej.body);
  check('app got host.verification rejected', !!(await sH.waitFor('host.verification', (p) => p.status === 'rejected' && p.rejectReason === 'ID photo is blurry')));
  const appSide = await api('GET', '/host/verification', { token: H.token });
  check('app sees the reason', appSide.body.status === 'rejected' && appSide.body.rejectReason === 'ID photo is blurry', appSide.body);
  check('reject again -> 409', code(await MOD.post(`/hosts/${H.id}/reject`, { reason: 'again' })) === 'INVALID_STATE');
  await api('POST', '/host/verification', {
    token: H.token,
    form: fileForm({ age: 25, fullName: 'Smoke Host Real', agreementAccepted: 'true' }, { identity: [PNG, 'id2.png', 'image/png'], ageProof: [PNG, 'p2.png', 'image/png'] }),
  });
  const appr = await SA.post(`/hosts/${H.id}/approve`);
  check('approve', appr.status === 200 && appr.body.application.status === 'approved' && appr.body.history.length === 1, appr.body);
  check('app got host.verification approved', !!(await sH.waitFor('host.verification', (p) => p.status === 'approved')));
  sH.socket.close();
  check('approve again -> 409', code(await SA.post(`/hosts/${H.id}/approve`)) === 'INVALID_STATE');
  check('approved list has host', (await SA.get('/hosts?verification=approved&limit=100')).body.items?.some((h) => h.id === H.id));

  // The age on the host card: from the approved application (not the rejected one), plus the
  // full years since they applied.
  const ageOnCard = async () => (await api('GET', `/hosts/${H.id}`, { token: U.token })).body.age;
  check('host card: age from the approved application', (await ageOnCard()) === 25);
  const approvedRow = await db('host_verifications').where({ user_id: numId(H.id), status: 'approved' }).first('id', 'submitted_at');
  const overTwoYears = new Date();
  overTwoYears.setUTCFullYear(overTwoYears.getUTCFullYear() - 2);
  overTwoYears.setUTCDate(overTwoYears.getUTCDate() - 1);
  await db('host_verifications').where({ id: approvedRow.id }).update({ submitted_at: overTwoYears });
  const agedUp = await ageOnCard();
  await db('host_verifications').where({ id: approvedRow.id }).update({ submitted_at: approvedRow.submitted_at });
  check('host card: age goes up with the years since applying', agedUp === 27, agedUp);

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
  const uStatusN = (await api('GET', '/notifications?limit=50', { token: U.token })).body.items?.filter((n) => n.type === 'account.status') ?? [];
  check('notification list: suspended, then active again', uStatusN[0]?.data.status === 'active' && uStatusN[1]?.data.status === 'suspended' && uStatusN[1].title === 'Account suspended', uStatusN);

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

  const FIN = adminApi(await adminLogin(finA));
  await phase2({ SA, SUP, MOD, FIN, superA, finA, H, U, order, pkgId: pkgs.body.items[0].id });
  await phase3({ SA, SUP, MOD, FIN, H, U, call: call.body });
  await phase4({ SA, SUP, MOD, FIN });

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

// Payouts, payments, settings, coin packages, gifts and admin accounts.
async function phase2({ SA, SUP, MOD, FIN, superA, finA, H, U, order, pkgId }) {
  section('Payouts');
  // H was blocked above; earnings are put in straight, as no real call was billed.
  await SA.post(`/users/${H.id}/status`, { status: 'active' });
  await db('users').where({ id: numId(H.id) }).update({ earnings_balance: 500 });
  const ask = (body) => api('POST', '/host/payouts', { token: H.token, body });
  const p1 = (await ask({ coins: 100, method: 'upi', details: { vpa: 'smoke.host@okaxis' } })).body;
  const p2 = (await ask({ coins: 50, method: 'bank', details: { accountName: 'Smoke Host', accountNumber: '123456789012', ifsc: 'HDFC0001234' } })).body;
  const p3 = (await ask({ coins: 30, method: 'upi', details: { vpa: 'smoke.host@ybl' } })).body;
  check('host made 3 payout requests', [p1, p2, p3].every((p) => p.status === 'pending'), [p1, p2, p3]);

  check('moderator: no payouts', code(await MOD.get('/payouts')) === 'FORBIDDEN');
  const supList = await SUP.get(`/payouts?host=${H.id}`);
  check('support: payouts list', supList.status === 200 && supList.body.total === 3, supList.body);
  const supOne = await SUP.get(`/payouts/${p1.id}`);
  check('support: no bank / UPI details', supOne.status === 200 && supOne.body.details === null && supOne.body.detailsHidden === true, supOne.body);
  check('support: cannot mark paid', code(await SUP.post(`/payouts/${p1.id}/paid`, { reference: 'UTR123456', amountInr: 50 })) === 'FORBIDDEN');

  const pend = await FIN.get('/payouts?limit=100');
  const ids = pend.body.items?.map((p) => p.id) ?? [];
  check('pending queue oldest first', ids.indexOf(p1.id) > -1 && ids.indexOf(p1.id) < ids.indexOf(p3.id), ids);
  check('pending total coins', pend.body.totalCoins >= 180 && pend.body.items.every((p) => p.status === 'pending'), pend.body.totalCoins);
  check('host shown in list', pend.body.items?.find((p) => p.id === p1.id)?.host.displayName === 'Smoke Host');
  const bank = await FIN.get(`/payouts?host=${H.id}&method=bank`);
  check('method filter', bank.body.total === 1 && bank.body.items[0].id === p2.id, bank.body);
  check('search by payout id', (await FIN.get(`/payouts?status=all&q=${p3.id}`)).body.items?.map((p) => p.id).join() === p3.id);
  check('search by host phone', (await FIN.get(`/payouts?q=${H.phone}`)).body.total === 3);
  check('bad status -> 400', code(await FIN.get('/payouts?status=maybe')) === 'VALIDATION');
  check('bad payout id -> 404', (await FIN.get('/payouts/pay_abc')).status === 404);
  check('unknown payout -> 404', (await FIN.get('/payouts/pay_99999999')).status === 404);

  const d1 = await FIN.get(`/payouts/${p1.id}`);
  check('finance: UPI details', d1.body.details?.vpa === 'smoke.host@okaxis' && d1.body.detailsHidden === false, d1.body);
  check('payout detail: host and history', d1.body.host?.id === H.id && d1.body.history?.length === 2, d1.body);
  const d2 = await FIN.get(`/payouts/${p2.id}`);
  check('finance: bank details', d2.body.details?.accountNumber === '123456789012' && d2.body.details.ifsc === 'HDFC0001234', d2.body.details);

  check('paid without reference -> 400', code(await FIN.post(`/payouts/${p1.id}/paid`, { amountInr: 50 })) === 'VALIDATION');
  check('paid with 0 rupees -> 400', code(await FIN.post(`/payouts/${p1.id}/paid`, { reference: 'UTR123456', amountInr: 0 })) === 'VALIDATION');
  check('paid with odd reference -> 400', code(await FIN.post(`/payouts/${p1.id}/paid`, { reference: 'UTR<script>', amountInr: 50 })) === 'VALIDATION');
  const paid = await FIN.post(`/payouts/${p1.id}/paid`, { reference: 'UTR 4455 6677', amountInr: 50, note: 'Paid by IMPS' });
  check(
    'finance marks paid',
    paid.body.payout?.status === 'paid' && paid.body.payout.reference === 'UTR 4455 6677' && paid.body.payout.paidAmountInr === 50 && paid.body.payout.processedBy?.email === finA.email,
    paid.body,
  );
  check('paid again -> 409', code(await FIN.post(`/payouts/${p1.id}/paid`, { reference: 'UTR123456', amountInr: 50 })) === 'INVALID_STATE');
  check('reject paid one -> 409', code(await FIN.post(`/payouts/${p1.id}/reject`, { reason: 'late' })) === 'INVALID_STATE');
  check('reject without reason -> 400', code(await FIN.post(`/payouts/${p2.id}/reject`, {})) === 'VALIDATION');
  const rej = await SA.post(`/payouts/${p2.id}/reject`, { reason: 'Account number does not match the name' });
  check('super admin rejects', rej.body.payout?.status === 'rejected' && rej.body.payout.rejectReason === 'Account number does not match the name', rej.body);
  const hostNow = await SA.get(`/users/${H.id}`);
  check('rejected coins back in earnings', hostNow.body.user?.earningsBalance === 500 - 100 - 30, hostNow.body.user?.earningsBalance);
  const appPays = await api('GET', '/host/payouts', { token: H.token });
  const byId = Object.fromEntries((appPays.body.items ?? []).map((p) => [p.id, p]));
  check('app sees paid and rejected', byId[p1.id]?.status === 'paid' && byId[p2.id]?.rejectReason === 'Account number does not match the name', appPays.body);
  const devPaid = await api('POST', `/dev/payouts/${p3.id}/paid`, { dev: true });
  check('dev route still settles', devPaid.body.status === 'paid', devPaid.body);
  check('paid list', (await FIN.get(`/payouts?status=paid&host=${H.id}`)).body.total === 2);
  const payAud = await SA.get(`/audit-logs?target=${p1.id}`);
  const payActions = payAud.body.items?.map((a) => a.action) ?? [];
  check('payout audit: details views and paid', payActions.includes('payout.paid') && payActions.filter((a) => a === 'payout.details_view').length === 1, payActions);
  check(
    'payout audit has rupees and reference',
    payAud.body.items?.find((a) => a.action === 'payout.paid')?.details?.reference === 'UTR 4455 6677' && payAud.body.items[0].targetId === p1.id,
    payAud.body.items?.[0],
  );
  check('reject logged', (await SA.get(`/audit-logs?target=${p2.id}&action=payout.reject`)).body.total === 1);

  section('Payments');
  check('moderator: no payments', code(await MOD.get('/payments')) === 'FORBIDDEN');
  check('support: payments', (await SUP.get('/payments')).status === 200);
  const vip = await api('POST', '/payments/orders', { token: U.token, body: { purpose: 'vip' } });
  const mine = await FIN.get(`/payments?user=${U.id}`);
  check('orders of one user', mine.body.total === 2 && mine.body.items[0].id === vip.body.id && mine.body.items[0].user.id === U.id, mine.body);
  check('paid amount adds only paid orders', mine.body.paidAmountInr === order.body.amountInr, mine.body.paidAmountInr);
  check('status filter', (await FIN.get(`/payments?user=${U.id}&status=pending`)).body.items?.map((o) => o.id).join() === vip.body.id);
  check('purpose filter', (await FIN.get(`/payments?user=${U.id}&purpose=coins`)).body.items?.map((o) => o.id).join() === order.body.id);
  check('search by order id', (await FIN.get(`/payments?q=${order.body.id}`)).body.items?.map((o) => o.id).join() === order.body.id);
  check('search by phone', (await FIN.get(`/payments?q=${U.phone}`)).body.total === 2);
  check('bad purpose -> 400', code(await FIN.get('/payments?purpose=gift')) === 'VALIDATION');

  section('Settings');
  check('support: no settings', code(await SUP.get('/settings')) === 'FORBIDDEN');
  const s0 = await FIN.get('/settings');
  check('finance: reads settings', s0.status === 200 && Number.isInteger(s0.body.settings?.videoCoinsPerMinute), s0.body);
  const orig = s0.body.settings;
  check('finance: cannot change', code(await FIN.patch('/settings', { videoCoinsPerMinute: 9 })) === 'FORBIDDEN');
  check('empty change -> 400', code(await SA.patch('/settings', {})) === 'VALIDATION');
  check('unknown setting -> 400', code(await SA.patch('/settings', { freeCoins: 5 })) === 'VALIDATION');
  check('host share over 100 -> 400', code(await SA.patch('/settings', { hostSharePercent: 101 })) === 'VALIDATION');
  check('no VIP benefits -> 400', code(await SA.patch('/settings', { vipBenefits: [] })) === 'VALIDATION');
  check('same value -> 400', code(await SA.patch('/settings', { hostSharePercent: orig.hostSharePercent })) === 'VALIDATION');
  const s1 = await SA.patch('/settings', { videoCoinsPerMinute: orig.videoCoinsPerMinute + 1, roomEntryFeeCoins: 25, voiceCoinsPerMinute: orig.voiceCoinsPerMinute });
  check('change settings', s1.body.settings?.videoCoinsPerMinute === orig.videoCoinsPerMinute + 1 && s1.body.settings.roomEntryFeeCoins === 25, s1.body);
  const cfg = await api('GET', '/config');
  check('app config uses it', cfg.body.videoCoinsPerMinute === orig.videoCoinsPerMinute + 1 && cfg.body.roomEntryFeeCoins === 25, cfg.body);
  const sAud = (await SA.get('/audit-logs?action=settings.update&limit=1')).body.items?.[0];
  check(
    'settings audit has only the changes',
    sAud?.details?.after?.videoCoinsPerMinute === orig.videoCoinsPerMinute + 1 && !('voiceCoinsPerMinute' in (sAud.details.after ?? {})) && sAud.details.before.videoCoinsPerMinute === orig.videoCoinsPerMinute,
    sAud,
  );
  const restore = await SA.patch('/settings', { videoCoinsPerMinute: orig.videoCoinsPerMinute, roomEntryFeeCoins: orig.roomEntryFeeCoins });
  check('settings put back', restore.body.settings?.videoCoinsPerMinute === orig.videoCoinsPerMinute && restore.body.settings.roomEntryFeeCoins === orig.roomEntryFeeCoins, restore.body);

  // Room seats (VIP priority) and the support email. The legal links are now the hosted pages.
  check('VIP seats not below the limit -> 400', code(await SA.patch('/settings', { roomListenerLimit: 5, roomVipSeats: 5 })) === 'VALIDATION');
  check('limit of 1 -> 400', code(await SA.patch('/settings', { roomListenerLimit: 1 })) === 'VALIDATION');
  check('old link settings are gone -> 400', code(await SA.patch('/settings', { termsUrl: 'https://example.com/terms' })) === 'VALIDATION');
  check('bad support email -> 400', code(await SA.patch('/settings', { supportEmail: 'not-an-email' })) === 'VALIDATION');
  const s2 = await SA.patch('/settings', { roomListenerLimit: 50, roomVipSeats: 5, supportEmail: 'help@example.com' });
  check('save seats and support email', s2.body.settings?.roomListenerLimit === 50 && s2.body.settings.roomVipSeats === 5 && s2.body.settings.supportEmail === 'help@example.com' && !('termsUrl' in s2.body.settings), s2.body);
  const cfg2 = await api('GET', '/config');
  check(
    'app config: seats, support email, hosted page links',
    cfg2.body.roomListenerLimit === 50 && cfg2.body.roomVipSeats === 5 && cfg2.body.supportEmail === 'help@example.com' && /\/pages\/privacy$/.test(cfg2.body.privacyUrl) && /\/pages\/delete-account$/.test(cfg2.body.deleteAccountUrl),
    cfg2.body,
  );
  const termsHtml = await (await fetch(`${BASE}/pages/terms`)).text();
  check('pages show the support email', termsHtml.includes('mailto:help@example.com'));
  check('VIP seats alone must stay below the saved limit', code(await SA.patch('/settings', { roomVipSeats: 50 })) === 'VALIDATION');
  const s3 = await SA.patch('/settings', { roomListenerLimit: orig.roomListenerLimit, roomVipSeats: orig.roomVipSeats, supportEmail: orig.supportEmail });
  check('seats and support email put back', s3.body.settings?.roomListenerLimit === orig.roomListenerLimit && s3.body.settings.supportEmail === orig.supportEmail, s3.body);

  section('Coin packages and gifts');
  const pk0 = await FIN.get('/coin-packages');
  check('packages with sold counts', pk0.body.items?.find((p) => p.id === pkgId)?.sold >= 1, pk0.body.items);
  check('finance: cannot add package', code(await FIN.post('/coin-packages', { coins: 10, priceInr: 5 })) === 'FORBIDDEN');
  check('package price 0 -> 400', code(await SA.post('/coin-packages', { coins: 10, priceInr: 0 })) === 'VALIDATION');
  check('package unknown field -> 400', code(await SA.post('/coin-packages', { coins: 10, priceInr: 5, bonus: 3 })) === 'VALIDATION');
  const pk = await SA.post('/coin-packages', { coins: 999, priceInr: 77, sortOrder: 99 });
  check('add package', pk.body.package?.coins === 999 && pk.body.package.isActive === true && pk.body.package.isPopular === false && pk.body.package.sold === 0, pk.body);
  const appPk = () => api('GET', '/coin-packages', { token: U.token }).then((r) => r.body.items.some((p) => p.id === pk.body.package.id));
  check('app sees new package', await appPk());
  const pkOff = await SA.patch(`/coin-packages/${pk.body.package.id}`, { isActive: false, priceInr: 79 });
  check('hide package', pkOff.body.package?.isActive === false && pkOff.body.package.priceInr === 79, pkOff.body);
  check('app no longer sees it', !(await appPk()));
  check('package same values -> 400', code(await SA.patch(`/coin-packages/${pk.body.package.id}`, { isActive: false })) === 'VALIDATION');
  check('unknown package -> 404', (await SA.patch('/coin-packages/pkg_99999999', { coins: 5 })).status === 404);
  const pkAud = await SA.get(`/audit-logs?target=${pk.body.package.id}`);
  const upd = pkAud.body.items?.find((a) => a.action === 'package.update');
  check('package audit with API names', upd?.details?.before?.priceInr === 77 && upd.details.after.isActive === false && pkAud.body.total === 2, pkAud.body.items);

  check('gift icon too long -> 400', code(await SA.post('/gifts', { name: 'Big', icon: '🎈'.repeat(17), priceCoins: 5 })) === 'VALIDATION');
  const gift = await SA.post('/gifts', { name: `Smoke ${RUN}`, icon: '🎈', priceCoins: 7 });
  check('add gift', gift.body.gift?.icon === '🎈' && gift.body.gift.priceCoins === 7 && gift.body.gift.isActive === true, gift.body);
  const appGift = () => api('GET', '/gifts', { token: U.token }).then((r) => r.body.items.some((g) => g.id === gift.body.gift.id));
  check('app sees new gift', await appGift());
  const gOff = await SA.patch(`/gifts/${gift.body.gift.id}`, { isActive: false });
  check('hide gift', gOff.body.gift?.isActive === false && !(await appGift()), gOff.body);
  check('gifts list', (await FIN.get('/gifts')).body.items?.some((g) => g.id === gift.body.gift.id && g.sent === 0));

  section('Admin accounts');
  check('finance: no admins list', code(await FIN.get('/admins')) === 'FORBIDDEN');
  const list = await SA.get('/admins');
  check('admins list', list.body.items?.some((a) => a.email === superA.email && a.lockedUntil === null), list.body);
  const newEmail = `smoke-new-${RUN}@test.local`;
  check('bad email -> 400', code(await SA.post('/admins', { email: 'nope', name: 'X', role: 'support' })) === 'VALIDATION');
  check('bad role -> 400', code(await SA.post('/admins', { email: newEmail, name: 'X', role: 'owner' })) === 'VALIDATION');
  const na = await SA.post('/admins', { email: ` ${newEmail.toUpperCase()} `, name: 'Smoke New', role: 'support' });
  if (na.body.admin) created.push(numId(na.body.admin.id));
  check('create admin, password once', na.body.admin?.email === newEmail && na.body.admin.role === 'support' && na.body.password?.length === 16, na.body);
  check('same email again -> 409', code(await SA.post('/admins', { email: newEmail, name: 'Again', role: 'support' })) === 'INVALID_STATE');
  const naId = na.body.admin.id;
  const naToken = await adminLogin({ email: newEmail, password: na.body.password });
  check('new admin can log in', !!naToken);
  check('new support admin: no audit', code(await api('GET', '/admin/audit-logs', { token: naToken })) === 'FORBIDDEN');
  const promoted = await SA.patch(`/admins/${naId}`, { role: 'moderator', name: 'Smoke Mod' });
  check('change role and name', promoted.body.admin?.role === 'moderator' && promoted.body.admin.name === 'Smoke Mod', promoted.body);
  const naMe = await api('GET', '/admin/auth/me', { token: naToken });
  check('new role applies at once', naMe.body.permissions?.includes('hosts.review'), naMe.body.permissions);
  check('own role -> 400', code(await SA.patch(`/admins/adm_${superA.id}`, { role: 'support' })) === 'VALIDATION');
  check('nothing changed -> 400', code(await SA.patch(`/admins/${naId}`, { role: 'moderator' })) === 'VALIDATION');
  const reset = await SA.post(`/admins/${naId}/reset-password`);
  check('reset password', reset.body.password?.length === 16 && reset.body.password !== na.body.password, reset.body);
  check('reset logs them out', (await api('GET', '/admin/auth/me', { token: naToken })).status === 401);
  check('old password fails after reset', code(await api('POST', '/admin/auth/login', { body: { email: newEmail, password: na.body.password } })) === 'INVALID_CREDENTIALS');
  const naToken2 = await adminLogin({ email: newEmail, password: reset.body.password });
  check('own reset -> 400', code(await SA.post(`/admins/adm_${superA.id}/reset-password`)) === 'VALIDATION');
  check('disable self -> 400', code(await SA.post(`/admins/adm_${superA.id}/status`, { status: 'disabled' })) === 'VALIDATION');
  const dis = await SA.post(`/admins/${naId}/status`, { status: 'disabled' });
  check('disable admin', dis.body.admin?.status === 'disabled', dis.body);
  check('disabled: token dead', (await api('GET', '/admin/auth/me', { token: naToken2 })).status === 401);
  check('disabled: login 403', code(await api('POST', '/admin/auth/login', { body: { email: newEmail, password: reset.body.password } })) === 'FORBIDDEN');
  check('disable again -> 409', code(await SA.post(`/admins/${naId}/status`, { status: 'disabled' })) === 'INVALID_STATE');
  check('enable admin', (await SA.post(`/admins/${naId}/status`, { status: 'active' })).body.admin?.status === 'active');
  check('unknown admin -> 404', (await SA.patch('/admins/adm_99999999', { name: 'X' })).status === 404);
  const adAud = await SA.get(`/audit-logs?target=${naId}&limit=50`);
  const adActions = new Set(adAud.body.items?.map((a) => a.action));
  check(
    'admin changes logged with who',
    ['admin.create', 'admin.update', 'admin.password_reset', 'admin.status'].every((a) => adActions.has(a)) &&
      adAud.body.items.filter((a) => a.action !== 'auth.login').every((a) => a.admin?.email === superA.email),
    adAud.body.items?.map((a) => [a.action, a.admin?.email]),
  );
}

// ---------- Phase 3: reports review, live calls and rooms, coin corrections ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function connect(token) {
  const events = [];
  const socket = io(BASE, { auth: { token }, transports: ['websocket'], reconnection: false });
  socket.onAny((event, payload) => events.push({ event, payload }));
  const ready = new Promise((resolve, reject) => {
    socket.on('connect', resolve);
    socket.on('connect_error', reject);
  });
  async function waitFor(event, pred = () => true, ms = 4000) {
    const start = Date.now();
    while (Date.now() - start < ms) {
      const hit = events.find((e) => e.event === event && pred(e.payload));
      if (hit) return hit.payload;
      await sleep(50);
    }
    return null;
  }
  return { socket, ready, waitFor };
}

async function phase3({ SA, SUP, MOD, FIN, H, U, call }) {
  section('Reports review');
  const X = await appLogin(`Smoke Offender ${RUN}`);
  const R1 = await appLogin('Smoke Reporter One');
  const R2 = await appLogin('Smoke Reporter Two');
  const conv = await api('POST', '/conversations', { token: R1.token, body: { userId: X.id } });
  await api('POST', `/conversations/${conv.body.id}/messages`, { token: R1.token, body: { type: 'text', text: 'hi there' } });
  await api('POST', `/conversations/${conv.body.id}/messages`, { token: X.token, body: { type: 'text', text: `send me money ${RUN}` } });
  const report = (who, reason, extra = {}) =>
    api('POST', '/reports', { token: who.token, body: { targetType: 'user', targetId: X.id, contextType: 'chat', contextId: conv.body.id, reason, ...extra } });
  const rep1 = (await report(R1, 'Spam or scam', { details: 'asked for money' })).body.id;
  const rep2 = (await report(R2, 'Harassment or bullying')).body.id; // R2 is not in that chat
  const callRep = (await api('POST', '/reports', { token: U.token, body: { targetType: 'call', targetId: call.id, contextType: 'call', contextId: call.id, reason: 'Other' } })).body.id;
  check('reports made', [rep1, rep2, callRep].every((r) => /^rpt_\d+$/.test(r)), [rep1, rep2, callRep]);

  const mine = await SA.get(`/reports?subject=${X.id}`);
  check('queue: open reports about X, oldest first', mine.body.items?.map((r) => r.id).join() === [rep1, rep2].join(), mine.body);
  check('queue: subject, reporter and repeat count', mine.body.items?.[0].subject.id === X.id && mine.body.items[0].reporter.id === R1.id && mine.body.items[0].subjectOpenReports === 2 && mine.body.items[0].subjectStatus === 'active', mine.body.items?.[0]);
  check('call report is about the other side (the host)', (await SA.get(`/reports?q=${callRep}`)).body.items?.[0]?.subject?.id === H.id);
  check('search by the reported name', (await SA.get(`/reports?q=${encodeURIComponent(`Smoke Offender ${RUN}`)}`)).body.items?.some((r) => r.id === rep1));
  check('filter by reason', (await SA.get(`/reports?subject=${X.id}&reason=${encodeURIComponent('Spam or scam')}`)).body.total === 1);
  check('bad status -> 400', code(await SA.get('/reports?status=maybe')) === 'VALIDATION');
  check('bad reason -> 400', code(await SA.get('/reports?reason=nope')) === 'VALIDATION');
  check('support: can list reports', (await SUP.get('/reports')).status === 200);

  const d1 = await SA.get(`/reports/${rep1}`);
  const msgs = d1.body.context?.messages ?? [];
  check('detail: chat evidence up to the report', msgs.length === 2 && msgs[1].text === `send me money ${RUN}` && msgs[1].senderId === X.id, d1.body.context);
  check('detail: people and counts', d1.body.reporter?.id === R1.id && d1.body.subject?.id === X.id && d1.body.subjectStats?.reportsOpen === 2 && d1.body.otherReports?.length === 1, d1.body);
  check('chat view written to audit log', (await SA.get(`/audit-logs?target=${rep1}&action=report.chat_view`)).body.total >= 1);
  const supD = await SUP.get(`/reports/${rep1}`);
  check('support: no chat messages', supD.status === 200 && supD.body.context.messages === null && /Only Super Admin/.test(supD.body.context.note), supD.body.context);
  const d2 = await SA.get(`/reports/${rep2}`);
  check('reporter not in that chat: not shown', d2.body.context.messages === null && /not in this chat/.test(d2.body.context.note), d2.body.context);
  check('unknown report -> 404', (await SA.get('/reports/rpt_99999999')).status === 404);

  check('support: cannot review -> 403', code(await SUP.post(`/reports/${rep1}/review`, { outcome: 'dismissed' })) === 'FORBIDDEN');
  check('warn without message -> 400', code(await MOD.post(`/reports/${rep1}/review`, { outcome: 'warned' })) === 'VALIDATION');
  check('suspend without note -> 400', code(await MOD.post(`/reports/${rep1}/review`, { outcome: 'suspended' })) === 'VALIDATION');
  check('bad outcome -> 400', code(await MOD.post(`/reports/${rep1}/review`, { outcome: 'banned' })) === 'VALIDATION');

  const sX = connect(X.token);
  await sX.ready;
  const warnText = `No asking for money on SJoy ${RUN}`;
  const w = await MOD.post(`/reports/${rep1}/review`, { outcome: 'warned', message: warnText, note: 'first time' });
  check('moderator warns', w.status === 200 && w.body.report.status === 'closed' && w.body.report.outcome === 'warned' && w.body.report.reviewedBy?.name === 'Smoke moderator' && w.body.closedReports === 1 && w.body.statusChanged === false, w.body);
  check('X got account.warning (and not who reported)', !!(await sX.waitFor('account.warning', (p) => p.message === warnText && Object.keys(p).length === 1)));
  sX.socket.close();
  check('review again -> 409', code(await MOD.post(`/reports/${rep1}/review`, { outcome: 'dismissed' })) === 'INVALID_STATE');

  const rep3 = (await report(R1, 'Inappropriate content')).body.id;
  const s = await MOD.post(`/reports/${rep2}/review`, { outcome: 'suspended', note: 'repeat abuse', closeOthers: true });
  check('suspend + close the others', s.status === 200 && s.body.closedReports === 2 && s.body.statusChanged === true, s.body);
  check('X suspended, app gets ACCOUNT_SUSPENDED', (await SA.get(`/users/${X.id}`)).body.user.status === 'suspended' && code(await api('GET', '/wallet', { token: X.token })) === 'ACCOUNT_SUSPENDED');
  const r3 = await SA.get(`/reports/${rep3}`);
  check('other report closed with the same decision', r3.body.report.status === 'closed' && r3.body.report.outcome === 'suspended');
  const stAud = await SA.get(`/audit-logs?target=${X.id}&action=user.status`);
  check('status change reason names the report', stAud.body.items?.[0]?.details?.reason?.startsWith(`Report ${rep2}:`), stAud.body.items?.[0]);
  check('closed report logged with closedWith', (await SA.get(`/audit-logs?target=${rep3}&action=report.review`)).body.items?.[0]?.details?.closedWith === rep2);
  const rep4 = (await api('POST', '/reports', { token: R1.token, body: { targetType: 'user', targetId: X.id, contextType: 'chat', contextId: conv.body.id, reason: 'Other' } }));
  check('suspended user can still be reported', rep4.status === 200, rep4.body);
  const b = await SA.post(`/reports/${rep4.body.id}/review`, { outcome: 'blocked', note: 'third strike' });
  check('block: suspended -> blocked', b.body.statusChanged === true && (await SA.get(`/users/${X.id}`)).body.user.status === 'blocked', b.body);

  const dis = await MOD.post(`/reports/${callRep}/review`, { outcome: 'dismissed' });
  check('dismiss: closed, host untouched', dis.body.report.outcome === 'dismissed' && (await SA.get(`/users/${H.id}`)).body.user.status === 'active', dis.body);
  check('closed list', (await SA.get(`/reports?status=closed&subject=${X.id}`)).body.total === 4);
  check('outcome filter', (await SA.get(`/reports?status=all&subject=${X.id}&outcome=warned`)).body.total === 1);
  const tab = await SA.get(`/users/${X.id}/reports?side=against`);
  check('user tab shows the review', tab.body.total === 4 && tab.body.items.every((r) => r.status === 'closed' && r.reviewedBy?.name), tab.body.items?.map((r) => [r.outcome, r.reviewedBy?.name]));
  check('host stats count call reports', (await SA.get(`/users/${H.id}`)).body.stats.reportsAgainst >= 2);
  check('reporter told it was reviewed (notification list)', (await api('GET', '/notifications', { token: R1.token })).body.items?.some((n) => n.type === 'report.reviewed'));

  // "Report a problem" from the app's Settings: about the app, no one to act on.
  const appRep = await api('POST', '/reports', { token: R2.token, body: { targetType: 'app', targetId: 'support', contextType: 'settings', contextId: 'support', reason: 'Other', details: `Wallet screen is blank ${RUN}` } });
  check('app problem report made', appRep.status === 200 && /^rpt_\d+$/.test(appRep.body.id), appRep.body);
  const appQ = await SA.get('/reports?targetType=app');
  const appItem = appQ.body.items?.find((r) => r.id === appRep.body.id);
  check('queue: filter targetType=app', !!appItem && appQ.body.items.every((r) => r.targetType === 'app'), appQ.body);
  check('app report: no target, context or subject', appItem?.targetId === null && appItem.contextType === 'settings' && appItem.contextId === null && appItem.subject === null && appItem.subjectOpenReports === 0, appItem);
  const appD = await SA.get(`/reports/${appRep.body.id}`);
  check('app report detail: note, no evidence', appD.status === 200 && appD.body.context.type === 'settings' && /Settings/.test(appD.body.context.note) && appD.body.subject === null && appD.body.report.details === `Wallet screen is blank ${RUN}`, appD.body);
  check('app report: warn -> 409 (no person)', code(await MOD.post(`/reports/${appRep.body.id}/review`, { outcome: 'warned', message: 'x x x' })) === 'INVALID_STATE');
  const appDone = await MOD.post(`/reports/${appRep.body.id}/review`, { outcome: 'dismissed', note: 'Fixed in the next build' });
  check('app report closed', appDone.status === 200 && appDone.body.report.status === 'closed', appDone.body);
  check('bad targetType filter -> 400', code(await SA.get('/reports?targetType=thing')) === 'VALIDATION');

  section('Live calls and rooms');
  await db('users').where({ id: numId(U.id) }).update({ coin_balance: 1000 });
  await api('PATCH', '/host/availability', { token: H.token, body: { availability: 'online' } });
  const c1 = await api('POST', '/calls', { token: U.token, body: { calleeId: H.id, type: 'voice' } });
  await api('POST', `/calls/${c1.body.id}/accept`, { token: H.token });
  const H2 = await appLogin('Smoke Room Host');
  await db('users').where({ id: numId(H2.id) }).update({ host_verification: 'approved' });
  const room = await api('POST', '/rooms', { token: H2.token, body: { name: `Smoke room ${RUN}` } });
  await api('POST', `/rooms/${room.body.id}/join`, { token: R1.token });
  const live = await SA.get('/live');
  const lc = live.body.calls?.find((c) => c.id === c1.body.id);
  check('live: active call with both sides', lc?.status === 'active' && lc.caller.id === U.id && lc.callee.id === H.id && lc.coinsCharged > 0, lc ?? live.body);
  const lr = live.body.rooms?.find((r) => r.id === room.body.id);
  check('live: room with host and listener', lr?.host.id === H2.id && lr.listenerCount === 1 && lr.giftCoins === 0, lr ?? live.body);
  check('live: match count is a number', Number.isInteger(live.body.matchSearching));

  // Free / paid entry for a live room.
  check('support: cannot change entry -> 403', code(await SUP.post(`/rooms/${room.body.id}/entry`, { isPaid: true })) === 'FORBIDDEN');
  check('finance: cannot change entry -> 403', code(await FIN.post(`/rooms/${room.body.id}/entry`, { isPaid: true })) === 'FORBIDDEN');
  check('entry without isPaid -> 400', code(await MOD.post(`/rooms/${room.body.id}/entry`, {})) === 'VALIDATION');
  const feeBefore = (await SA.get('/settings')).body.settings.roomEntryFeeCoins;
  if (feeBefore !== null) await SA.patch('/settings', { roomEntryFeeCoins: null });
  check('paid before a fee is set -> 409', code(await MOD.post(`/rooms/${room.body.id}/entry`, { isPaid: true })) === 'INVALID_STATE');
  await SA.patch('/settings', { roomEntryFeeCoins: 30 });
  const r1Coins = (await api('GET', '/me', { token: R1.token })).body.coinBalance;
  const sR0 = connect(R1.token);
  await sR0.ready;
  await sleep(300);
  const pe = await MOD.post(`/rooms/${room.body.id}/entry`, { isPaid: true });
  check('moderator makes the room paid', pe.body.room?.isPaid === true && pe.body.room.listenerCount === 1, pe.body);
  check('room members got room.updated', !!(await sR0.waitFor('room.updated', (p) => p.roomId === room.body.id && p.isPaid === true && p.entryFee === 30)));
  check('app sees the fee', (await api('GET', `/rooms/${room.body.id}`, { token: U.token })).body.entryFee === 30);
  await SA.patch('/settings', { roomEntryFeeCoins: 35 });
  check('fee change in settings: paid room got room.updated', !!(await sR0.waitFor('room.updated', (p) => p.roomId === room.body.id && p.entryFee === 35)));
  sR0.socket.close();
  check('app sees the new fee', (await api('GET', `/rooms/${room.body.id}`, { token: U.token })).body.entryFee === 35);
  check('listener already inside was not charged', (await api('GET', '/me', { token: R1.token })).body.coinBalance === r1Coins);
  check('already paid -> 409', code(await MOD.post(`/rooms/${room.body.id}/entry`, { isPaid: true })) === 'INVALID_STATE');
  const fe = await SA.post(`/rooms/${room.body.id}/entry`, { isPaid: false });
  check('super admin makes it free again', fe.body.room?.isPaid === false && (await api('GET', `/rooms/${room.body.id}`, { token: U.token })).body.entryFee === 0, fe.body);
  const entryAud = await SA.get(`/audit-logs?target=${room.body.id}&action=room.entry`);
  check('entry changes logged', entryAud.body.total === 2 && entryAud.body.items[1].details.isPaid === true && entryAud.body.items[1].details.entryFee === 30, entryAud.body.items);
  await SA.patch('/settings', { roomEntryFeeCoins: feeBefore });
  check('entry: unknown room -> 404', (await MOD.post('/rooms/room_99999999/entry', { isPaid: true })).status === 404);
  check('support: can see live', (await SUP.get('/live')).status === 200);
  check('support: cannot end -> 403', code(await SUP.post(`/calls/${c1.body.id}/end`, { reason: 'test' })) === 'FORBIDDEN');
  check('finance: cannot end -> 403', code(await FIN.post(`/rooms/${room.body.id}/end`, { reason: 'test' })) === 'FORBIDDEN');
  check('end without reason -> 400', code(await MOD.post(`/calls/${c1.body.id}/end`, {})) === 'VALIDATION');
  const sU = connect(U.token);
  await sU.ready;
  const e1 = await MOD.post(`/calls/${c1.body.id}/end`, { reason: 'Nudity reported' });
  check('moderator ends the call', e1.body.call?.status === 'ended' && e1.body.call.endReason === 'admin', e1.body);
  check('caller got call.ended (admin)', !!(await sU.waitFor('call.ended', (p) => p.id === c1.body.id && p.endReason === 'admin')));
  sU.socket.close();
  check('app sees the call ended', (await api('GET', `/calls/${c1.body.id}`, { token: U.token })).body.endReason === 'admin');
  check('end again -> 409', code(await MOD.post(`/calls/${c1.body.id}/end`, { reason: 'again' })) === 'INVALID_STATE');
  check('unknown call -> 404', (await MOD.post('/calls/call_99999999/end', { reason: 'test' })).status === 404);
  const c2 = await api('POST', '/calls', { token: U.token, body: { calleeId: H.id, type: 'video' } });
  const e2 = await SA.post(`/calls/${c2.body.id}/end`, { reason: 'Stuck ringing' });
  check('ringing call -> cancelled', e2.body.call?.status === 'cancelled', e2.body);
  const sR = connect(R1.token);
  await sR.ready;
  // The listener's socket joins the room channel on connect (it is already inside).
  await sleep(300);
  const er = await MOD.post(`/rooms/${room.body.id}/end`, { reason: 'Hate speech' });
  check('moderator ends the room', er.body.room?.status === 'ended', er.body);
  check('listener got room.ended with reason admin_closed', !!(await sR.waitFor('room.ended', (p) => p.roomId === room.body.id && p.reason === 'admin_closed')));
  sR.socket.close();
  check('room gone from live', !(await SA.get('/live')).body.rooms.some((r) => r.id === room.body.id));
  check('end room again -> 409', code(await MOD.post(`/rooms/${room.body.id}/end`, { reason: 'again' })) === 'INVALID_STATE');
  check('entry on an ended room -> 409', code(await MOD.post(`/rooms/${room.body.id}/entry`, { isPaid: true })) === 'INVALID_STATE');
  const callAud = await SA.get(`/audit-logs?target=${c1.body.id}`);
  check('call end logged with reason', callAud.body.items?.[0]?.action === 'call.end' && callAud.body.items[0].details.reason === 'Nudity reported' && callAud.body.items[0].details.was === 'active', callAud.body.items?.[0]);
  const roomAud = await SA.get(`/audit-logs?target=${room.body.id}`);
  check('room end logged with listeners', roomAud.body.items?.[0]?.action === 'room.end' && roomAud.body.items[0].details.listeners === 1, roomAud.body.items?.[0]);

  section('Coin corrections');
  const bal = async () => (await SA.get(`/users/${U.id}`)).body.user.coinBalance;
  const b0 = await bal();
  const add = await FIN.post(`/users/${U.id}/coins`, { direction: 'credit', kind: 'refund', coins: 40, reason: `Call dropped ${RUN}` });
  check('finance refunds 40 coins', add.status === 200 && add.body.user.coinBalance === b0 + 40 && add.body.adjustment.kind === 'refund' && add.body.adjustment.balanceAfter === b0 + 40, add.body);
  const w1 = await api('GET', '/wallet', { token: U.token });
  check('app wallet shows "Refund"', w1.body.coinBalance === b0 + 40 && w1.body.items[0].type === 'refund' && w1.body.items[0].title === 'Refund' && w1.body.items[0].coins === 40, w1.body.items?.[0]);
  const refundN = (await api('GET', '/notifications', { token: U.token })).body.items?.[0];
  check('notification list: "Refund received"', refundN?.type === 'wallet.credit' && refundN.title === 'Refund received' && refundN.data.coins === '40', refundN);
  const rm = await SA.post(`/users/${U.id}/coins`, { direction: 'debit', coins: 15, reason: 'Added twice by mistake' });
  check('super admin removes 15', rm.body.user?.coinBalance === b0 + 25 && rm.body.adjustment.kind === 'correction', rm.body);
  check('app wallet shows "Coins removed by support"', (await api('GET', '/wallet', { token: U.token })).body.items[0].title === 'Coins removed by support');
  check('removing more than they have -> 409', code(await FIN.post(`/users/${U.id}/coins`, { direction: 'debit', coins: b0 + 26, reason: 'too much' })) === 'INVALID_STATE');
  check('refund that removes -> 400', code(await FIN.post(`/users/${U.id}/coins`, { direction: 'debit', kind: 'refund', coins: 1, reason: 'nope' })) === 'VALIDATION');
  check('0 coins -> 400', code(await FIN.post(`/users/${U.id}/coins`, { direction: 'credit', coins: 0, reason: 'zero' })) === 'VALIDATION');
  check('over the limit -> 400', code(await FIN.post(`/users/${U.id}/coins`, { direction: 'credit', coins: 100001, reason: 'big' })) === 'VALIDATION');
  check('no reason -> 400', code(await FIN.post(`/users/${U.id}/coins`, { direction: 'credit', coins: 5 })) === 'VALIDATION');
  check('support: cannot adjust -> 403', code(await SUP.post(`/users/${U.id}/coins`, { direction: 'credit', coins: 5, reason: 'test' })) === 'FORBIDDEN');
  check('moderator: cannot adjust -> 403', code(await MOD.post(`/users/${U.id}/coins`, { direction: 'credit', coins: 5, reason: 'test' })) === 'FORBIDDEN');
  check('unknown user -> 404', (await FIN.post('/users/usr_99999999/coins', { direction: 'credit', coins: 5, reason: 'test' })).status === 404);
  check('balance unchanged by the refused ones', (await bal()) === b0 + 25);
  const led = await SA.get(`/users/${U.id}/wallet-ledger`);
  check('admin ledger shows why and who', led.body.items?.[1]?.adjustment?.reason === `Call dropped ${RUN}` && led.body.items[1].adjustment.admin?.name === 'Smoke finance' && led.body.items[0].adjustment?.reason === 'Added twice by mistake', led.body.items?.slice(0, 2));
  const coinAud = await SA.get(`/audit-logs?target=${U.id}&action=coins.adjust`);
  check('coin changes logged with before/after', coinAud.body.total === 2 && coinAud.body.items[1].details.before.coinBalance === b0 && coinAud.body.items[1].details.after.coinBalance === b0 + 40, coinAud.body.items);

  section('VIP by hand');
  const vipUserNow = async () => (await SA.get(`/users/${U.id}`)).body.user;
  check('support: cannot -> 403', code(await SUP.post(`/users/${U.id}/vip`, { action: 'activate', reason: 'test' })) === 'FORBIDDEN');
  check('moderator: cannot -> 403', code(await MOD.post(`/users/${U.id}/vip`, { action: 'activate', reason: 'test' })) === 'FORBIDDEN');
  check('no reason -> 400', code(await FIN.post(`/users/${U.id}/vip`, { action: 'activate' })) === 'VALIDATION');
  check('bad action -> 400', code(await FIN.post(`/users/${U.id}/vip`, { action: 'gift', reason: 'test' })) === 'VALIDATION');
  check('days with deactivate -> 400', code(await FIN.post(`/users/${U.id}/vip`, { action: 'deactivate', days: 3, reason: 'test' })) === 'VALIDATION');
  check('0 days -> 400', code(await FIN.post(`/users/${U.id}/vip`, { action: 'activate', days: 0, reason: 'test' })) === 'VALIDATION');
  check('unknown user -> 404', (await FIN.post('/users/usr_99999999/vip', { action: 'activate', reason: 'test' })).status === 404);
  if ((await vipUserNow()).isVip) await FIN.post(`/users/${U.id}/vip`, { action: 'deactivate', reason: 'reset for the test' });
  const vipAudBefore = (await SA.get(`/audit-logs?target=${U.id}&action=user.vip`)).body.total;
  check('deactivate when not VIP -> 409', code(await FIN.post(`/users/${U.id}/vip`, { action: 'deactivate', reason: 'nothing to end' })) === 'INVALID_STATE');
  const t0 = Date.now();
  const va = await FIN.post(`/users/${U.id}/vip`, { action: 'activate', days: 7, reason: `Payment failed ${RUN}` });
  const exp1 = Date.parse(va.body.user?.vipExpiresAt);
  check('finance activates 7 days', va.body.user?.isVip === true && Math.abs(exp1 - (t0 + 7 * 86_400_000)) < 60_000, va.body.user);
  check('app sees VIP', (await api('GET', '/vip', { token: U.token })).body.active === true && (await api('GET', '/me', { token: U.token })).body.isVip === true);
  const vipDays = (await SA.get('/settings')).body.settings.vipValidityDays;
  const vb = await SA.post(`/users/${U.id}/vip`, { action: 'activate', reason: 'Default days on top' });
  check('activate again adds the default days on top', Math.round((Date.parse(vb.body.user?.vipExpiresAt) - exp1) / 86_400_000) === vipDays, vb.body.user);
  check('VIP filter lists them', (await SA.get(`/users?vip=true&q=${U.id}`)).body.items?.some((x) => x.id === U.id));
  const vd = await FIN.post(`/users/${U.id}/vip`, { action: 'deactivate', reason: 'Refund given instead' });
  check('deactivate ends it now (shows expired)', vd.body.user?.isVip === false && Date.parse(vd.body.user.vipExpiresAt) <= Date.now(), vd.body.user);
  check('app sees VIP ended', (await api('GET', '/vip', { token: U.token })).body.active === false);
  const vipN = (await api('GET', '/notifications', { token: U.token })).body.items?.filter((n) => n.type === 'vip') ?? [];
  check('notification list: VIP ended, activated twice', vipN.length >= 3 && /ended/.test(vipN[0].title) && /activated/.test(vipN[1].title) && !!vipN[1].data.vipExpiresAt, vipN.slice(0, 3));
  const vipAud = await SA.get(`/audit-logs?target=${U.id}&action=user.vip`);
  check(
    'VIP changes logged with reason and dates',
    vipAud.body.total === vipAudBefore + 3 && vipAud.body.items[2].details.reason === `Payment failed ${RUN}` && vipAud.body.items[2].details.days === 7 && vipAud.body.items[0].details.action === 'deactivate' && !!vipAud.body.items[0].details.before.vipExpiresAt,
    vipAud.body.items,
  );

  section('Deleted accounts');
  const Z = await appLogin('Smoke Leaver');
  // Data that is kept for 180 days after the deletion, then erased.
  const ZF = await appLogin('Smoke Leaver Friend');
  const zConv = await api('POST', '/conversations', { token: Z.token, body: { userId: ZF.id } });
  await api('POST', `/conversations/${zConv.body.id}/messages`, { token: Z.token, body: { type: 'text', text: 'hello from Z' } });
  const zVoice = await api('POST', `/conversations/${zConv.body.id}/voice-notes`, { token: ZF.token, form: fileForm({}, { file: [adtsAudio(2), 'v.aac', 'audio/aac'] }) });
  check('leaver: chat with a voice note', zVoice.status === 200 && zVoice.body.type === 'voice', zVoice.body);
  const zVoiceFile = (await db('messages').where({ conversation_id: numId(zConv.body.id), type: 'voice' }).first('voice_file')).voice_file;
  const zRep = await api('POST', '/reports', { token: ZF.token, body: { targetType: 'user', targetId: Z.id, contextType: 'chat', contextId: zConv.body.id, reason: 'Spam or scam' } });
  await api('POST', `/users/${ZF.id}/block`, { token: Z.token });
  await api('POST', '/support/tickets', { token: Z.token, body: { subject: 'Before I go', category: 'account', message: 'Please delete my data' } });
  await api('POST', '/host/verification', {
    token: Z.token,
    form: fileForm({ age: 25, fullName: 'Zed Real Name', agreementAccepted: 'true' }, { identity: [PNG, 'id.png', 'image/png'], ageProof: [PDF, 'p.pdf', 'application/pdf'] }),
  });
  const zKycDir = path.join(env.privateDir, 'kyc', String(numId(Z.id)));
  const [zPayId] = await db('payout_requests').insert({ host_id: numId(Z.id), coins: 100, method: 'upi', details: encryptJson({ vpa: 'zed@upi' }), status: 'paid', created_at: new Date(), processed_at: new Date() });
  check('leaver: KYC files on disk', existsSync(zKycDir) && existsSync(path.join(env.privateDir, zVoiceFile)));
  const usersBefore = (await SA.get('/dashboard')).body.totals.users;
  check('the app deletes the account', (await api('DELETE', '/me', { token: Z.token })).body?.ok === true);
  const zd = await SA.get(`/users/${Z.id}`);
  check('admin sees deleted, when, and the old number', zd.body.user?.status === 'deleted' && !!Date.parse(zd.body.user.deletedAt) && zd.body.user.phone === Z.phone && zd.body.user.displayName === 'Deleted user', zd.body.user);
  check('status filter: deleted', (await SA.get(`/users?status=deleted&q=${Z.id}`)).body.items?.some((x) => x.id === Z.id));
  check('search by the old number finds it', (await SA.get(`/users?q=${Z.phone}`)).body.items?.some((x) => x.id === Z.id));
  check('bad status filter -> 400', code(await SA.get('/users?status=gone')) === 'VALIDATION');
  check('cannot reactivate -> 409', code(await SA.post(`/users/${Z.id}/status`, { status: 'active' })) === 'INVALID_STATE');
  check('cannot suspend -> 409', code(await SA.post(`/users/${Z.id}/status`, { status: 'suspended', reason: 'test test' })) === 'INVALID_STATE');
  check('no coins for a deleted account -> 409', code(await FIN.post(`/users/${Z.id}/coins`, { direction: 'credit', coins: 5, reason: 'test' })) === 'INVALID_STATE');
  check('no VIP for a deleted account -> 409', code(await FIN.post(`/users/${Z.id}/vip`, { action: 'activate', reason: 'test' })) === 'INVALID_STATE');
  check('dashboard does not count deleted accounts', (await SA.get('/dashboard')).body.totals.users === usersBefore - 1);

  // 180 days after the deletion the number is removed. A suspended account's number stays blocked.
  const Y = await appLogin('Smoke Banned Leaver');
  await api('POST', `/dev/users/${Y.id}/status`, { dev: true, body: { status: 'suspended' } });
  check('a suspended account deletes', (await api('DELETE', '/me', { token: Y.token })).body?.ok === true);
  // Deleting waits for a pending payout, and the code is not used up by the refusal.
  const PP = await appLogin('Smoke Payout Leaver');
  const [ppId] = await db('payout_requests').insert({ host_id: numId(PP.id), coins: 50, method: 'upi', details: encryptJson({ vpa: 'pp@upi' }), status: 'pending', created_at: new Date() });
  const ppP = { countryIso: 'IN', dialCode: '91', phone: PP.phone };
  await api('POST', '/account-deletion/code', { body: ppP });
  check('deletion without the app waits for a pending payout', code(await api('POST', '/account-deletion/confirm', { body: { ...ppP, code: OTP, confirm: true } })) === 'PAYOUT_PENDING');
  await db('payout_requests').where({ id: ppId }).update({ status: 'rejected', processed_at: new Date() });
  check('the same code works once it is settled', (await api('POST', '/account-deletion/confirm', { body: { ...ppP, code: OTP, confirm: true } })).body?.ok === true);

  const purge = (days) =>
    api('POST', '/dev/jobs/erase-deleted-accounts', { dev: true, body: { asOf: new Date(Date.now() + days * 86_400_000).toISOString() } });
  const adminPhone = async (u) => (await SA.get(`/users/${u.id}`)).body.user?.phone;
  const early = await purge(179);
  check('before 180 days the numbers stay', early.status === 200 && (await adminPhone(Z)) === Z.phone && (await adminPhone(Y)) === Y.phone, early.body);
  check('before 180 days the chat stays', !!(await db('conversations').where({ id: numId(zConv.body.id) }).first('id')) && existsSync(zKycDir));
  const late = await purge(181);
  check('after 180 days the job erases them', late.status === 200 && late.body.erased >= 3, late.body);
  check('admin sees the number removed', (await adminPhone(Z)) === null && (await adminPhone(Y)) === null);
  check('search by the old number no longer finds it', !(await SA.get(`/users?q=${Z.phone}`)).body.items?.some((x) => x.id === Z.id));
  const [zRow, yRow] = await Promise.all([Z, Y].map((u) => db('users').where({ id: numId(u.id) }).first('phone', 'deleted_phone', 'reserved_phone_hash', 'updated_at')));
  check('db: the active one keeps no number and no fingerprint', zRow.phone === `x${numId(Z.id)}` && zRow.deleted_phone === null && zRow.reserved_phone_hash === null, zRow);
  check('db: the suspended one keeps only a fingerprint', yRow.phone === `x${numId(Y.id)}` && yRow.deleted_phone === null && /^[0-9a-f]{64}$/.test(yRow.reserved_phone_hash ?? ''), yRow);
  check('db: changed at the real time, not the test date', new Date(yRow.updated_at).getTime() <= Date.now() + 5000, yRow.updated_at);
  const yPhone = { countryIso: 'IN', dialCode: '91', phone: Y.phone };
  await api('POST', '/auth/otp/send', { body: yPhone });
  check('its number still cannot sign up -> ACCOUNT_DELETED', code(await api('POST', '/auth/otp/verify', { body: { ...yPhone, code: OTP, acceptTerms: true } })) === 'ACCOUNT_DELETED');
  const zPhone = { countryIso: 'IN', dialCode: '91', phone: Z.phone };
  await api('POST', '/auth/otp/send', { body: zPhone });
  const zBack = await api('POST', '/auth/otp/verify', { body: { ...zPhone, code: OTP, acceptTerms: true } });
  check('the active one\'s number signs up as a new account', zBack.status === 200 && zBack.body.isNewUser === true && zBack.body.account.id !== Z.id, zBack.body);
  check('running it again changes nothing', (await purge(181)).body?.erased === 0);
  check('bad asOf -> 400', code(await api('POST', '/dev/jobs/erase-deleted-accounts', { dev: true, body: { asOf: 'soon' } })) === 'VALIDATION');

  const zid = numId(Z.id);
  check('erase: the chat and its messages are gone', !(await db('conversations').where({ id: numId(zConv.body.id) }).first('id')) && !(await db('messages').where({ conversation_id: numId(zConv.body.id) }).first('id')));
  check('erase: the voice note file is gone', !existsSync(path.join(env.privateDir, zVoiceFile)));
  check("erase: it left the friend's chat list", !(await api('GET', '/conversations', { token: ZF.token })).body.items?.some((c) => c.id === zConv.body.id));
  const zLeft = await Promise.all([
    db('support_tickets').where({ user_id: zid }).count({ n: '*' }).first(),
    db('blocks').where({ blocker_id: zid }).orWhere({ blocked_id: zid }).count({ n: '*' }).first(),
    db('sessions').where({ user_id: zid }).count({ n: '*' }).first(),
  ]);
  check('erase: support tickets, blocks and logins are gone', zLeft.every((r) => Number(r.n) === 0), zLeft);
  const zHv = await db('host_verifications').where({ user_id: zid }).first();
  check('erase: KYC name and files removed', zHv.full_name === 'Deleted user' && zHv.identity_file === '' && zHv.age_proof_file === '' && !existsSync(zKycDir), zHv);
  const zPayRow = await db('payout_requests').where({ id: zPayId }).first();
  check('erase: payout details removed, the amount kept', zPayRow.details === '' && zPayRow.coins === 100 && zPayRow.status === 'paid');
  check('admin sees when it was erased', !!Date.parse((await SA.get(`/users/${Z.id}`)).body.user?.erasedAt));
  const zHost = (await SA.get(`/hosts/${Z.id}`)).body;
  check('admin: no ID documents left', Array.isArray(zHost.application?.documents) && zHost.application.documents.length === 0, zHost.application);
  check('admin: the document link is 404', (await api('GET', `/admin/hosts/${Z.id}/kyc/${zHost.application.id}/identity`, { token: SA.token, raw: true })).status === 404);
  const zPay = (await FIN.get(`/payouts/pay_${zPayId}`)).body;
  check('admin: payout shows the details were erased', zPay.detailsErased === true && zPay.details === null && zPay.payout?.coins === 100, zPay);
  const zRepView = (await SA.get(`/reports/${zRep.body.id}`)).body;
  check('admin: the reported chat says it was erased', /erased 180 days/.test(zRepView.context?.note ?? ''), zRepView.context);

  section('Push device cleanup');
  const { cleanupDevices } = await import('../src/services/push.js');
  const PD = await appLogin('Smoke Pusher');
  const pdToken = `tok-clean-${RUN}`;
  await api('PUT', '/me/device', { token: PD.token, body: { token: pdToken, platform: 'android' } });
  const pdRow = () => db('devices').where({ token: pdToken }).first('id');
  await cleanupDevices();
  check('cleanup keeps a logged-in device', !!(await pdRow()));
  // The login expired without a logout: the device gets no more push and the cleanup removes it.
  await db('sessions').where({ user_id: numId(PD.id) }).update({ expires_at: new Date(Date.now() - 1000) });
  const pdPush = await api('POST', '/dev/push/test', { dev: true, body: { userId: PD.id } });
  check('no push to a device whose login expired', pdPush.body?.devices === 0, pdPush.body);
  await cleanupDevices();
  check('cleanup removes the device of an expired login', !(await pdRow()));
}


async function phase4({ SA, SUP, MOD, FIN }) {
  section('Legal pages');
  const list = await SUP.get('/pages');
  check('every role can read the pages', list.status === 200 && list.body.items?.length === 5 && list.body.items.find((p) => p.slug === 'terms')?.acceptance === true && list.body.items.find((p) => p.slug === 'privacy')?.acceptance === false, list.body);
  const t0 = (await SA.get('/pages/terms')).body;
  check('page detail: content, html, full document', t0.content?.length > 100 && t0.html.includes('<h2>') && t0.document.startsWith('<!DOCTYPE html>') && t0.version >= 1, { title: t0.title, version: t0.version });
  check('support: cannot edit -> 403', code(await SUP.put('/pages/terms', { title: 'x', content: 'y' })) === 'FORBIDDEN');
  check('finance: cannot edit -> 403', code(await FIN.put('/pages/privacy', { title: 'x', content: 'y' })) === 'FORBIDDEN');
  check('unknown page -> 404', (await SA.get('/pages/nope')).status === 404 && (await SA.put('/pages/nope', { title: 'Nope', content: 'x'.repeat(30) })).status === 404);
  check('content too short -> 400', code(await SA.put('/pages/guidelines', { title: 'Rules', content: 'short' })) === 'VALIDATION');
  check('new version only for Terms / Host Agreement -> 400', code(await SA.put('/pages/privacy', { title: 'Privacy Policy', content: 'x'.repeat(40), newVersion: true })) === 'VALIDATION');

  const g0 = (await SA.get('/pages/guidelines')).body;
  const marker = `Be kind ${RUN}`;
  const g1 = await SA.put('/pages/guidelines', { title: 'Community Guidelines', content: `${g0.content}\n\n## Extra\n- ${marker}\n<script>alert(1)</script>` });
  check('edit without a new version keeps the version', g1.status === 200 && g1.body.version === g0.version && g1.body.updatedBy?.name === 'Smoke super_admin', g1.body.updatedBy);
  const gWeb = await (await fetch(`${BASE}/pages/guidelines`)).text();
  check('the web page shows the change, HTML escaped', gWeb.includes(marker) && gWeb.includes('&lt;script&gt;') && !gWeb.includes('<script>'));
  check('the app JSON shows it too', (await api('GET', '/pages/guidelines')).body.html.includes(marker));
  const pAud = await SA.get('/audit-logs?action=page.update');
  check('page change logged', pAud.body.items?.[0]?.details?.page === 'guidelines' && pAud.body.items[0].details.newVersion === false, pAud.body.items?.[0]);
  await SA.put('/pages/guidelines', { title: g0.title, content: g0.content });

  // A new Terms version: everyone must accept again.
  const L = await appLogin('Smoke Legal');
  check('fresh account accepted the current Terms', (await api('GET', '/me', { token: L.token })).body.mustAcceptTerms === false);
  const t1 = await SA.put('/pages/terms', { title: t0.title, content: t0.content, newVersion: true });
  check('publish a new Terms version', t1.status === 200 && t1.body.version === t0.version + 1, { version: t1.body.version });
  check('config has the new version', (await api('GET', '/config')).body.termsVersion === t0.version + 1);
  const lMe = (await api('GET', '/me', { token: L.token })).body;
  check('the user must accept again', lMe.mustAcceptTerms === true && lMe.termsAcceptedVersion === t0.version, lMe);
  const lAcc = await api('POST', '/me/terms-acceptance', { token: L.token, body: { accepted: true } });
  check('accept the new version', lAcc.body.mustAcceptTerms === false && lAcc.body.termsAcceptedVersion === t0.version + 1, lAcc.body);
  const lAdmin = (await SA.get(`/users/${L.id}`)).body.user;
  check('admin sees which Terms version and when', lAdmin.termsVersion === t0.version + 1 && !!Date.parse(lAdmin.termsAcceptedAt), lAdmin);
  // An existing account that ticks the box at login accepts it too.
  const L2 = await appLogin('Smoke Legal Two');
  await SA.put('/pages/terms', { title: t0.title, content: t0.content, newVersion: true });
  const l2Phone = { countryIso: 'IN', dialCode: '91', phone: L2.phone };
  await api('POST', '/auth/otp/send', { body: l2Phone });
  const l2Login = await api('POST', '/auth/otp/verify', { body: { ...l2Phone, code: OTP, acceptTerms: true } });
  check('login with the box ticked accepts the new version', l2Login.body.account?.mustAcceptTerms === false && l2Login.body.account.termsAcceptedVersion === t0.version + 2, l2Login.body.account);

  // A new Host Agreement version.
  const HA = await appLogin('Smoke Agreement Host');
  await api('POST', '/host/verification', {
    token: HA.token,
    form: fileForm({ age: 30, fullName: 'Smoke Agreement Host', agreementAccepted: 'true' }, { identity: [PNG, 'id.png', 'image/png'], ageProof: [PNG, 'p.png', 'image/png'] }),
  });
  const ha0 = (await SA.get('/pages/host-agreement')).body;
  await SA.put('/pages/host-agreement', { title: ha0.title, content: ha0.content, newVersion: true });
  const haV = (await api('GET', '/host/verification', { token: HA.token })).body;
  check('the host must accept the new Host Agreement', haV.mustAcceptAgreement === true && haV.currentAgreementVersion === ha0.version + 1 && haV.agreementVersion === ha0.version, haV);
  const haAcc = await api('POST', '/host/agreement-acceptance', { token: HA.token, body: { accepted: true } });
  check('host accepts it', haAcc.body.mustAcceptAgreement === false && haAcc.body.agreementVersion === ha0.version + 1, haAcc.body);
  const haAdmin = (await SA.get(`/users/${HA.id}`)).body.user;
  check('admin sees the Host Agreement version', haAdmin.hostAgreementVersion === ha0.version + 1 && !!Date.parse(haAdmin.hostAgreementAcceptedAt), haAdmin);

  section('Help & Support (admin)');
  const SU = await appLogin(`Smoke Support User ${RUN}`);
  const sSU = connect(SU.token);
  await sSU.ready;
  const tk = await api('POST', '/support/tickets', { token: SU.token, body: { subject: `Payout missing ${RUN}`, category: 'payment', message: 'My coins did not arrive after paying' } });
  check('user opened a ticket', tk.status === 200, tk.body);
  const q = await SUP.get('/support/tickets?waiting=true&limit=100');
  const item = q.body.items?.find((t) => t.id === tk.body.id);
  check('queue: waiting for a reply, unread for the team', !!item && item.waitingForReply === true && item.unreadCount === 1 && item.user.id === SU.id && item.user.displayName === `Smoke Support User ${RUN}`, item);
  check('search by ticket id', (await SA.get(`/support/tickets?q=${tk.body.id}&status=all`)).body.items?.[0]?.id === tk.body.id);
  check('search by name', (await SA.get(`/support/tickets?q=${encodeURIComponent(`Smoke Support User ${RUN}`)}`)).body.items?.some((t) => t.id === tk.body.id));
  check('filter by category and user', (await SA.get(`/support/tickets?category=payment&user=${SU.id}`)).body.total === 1 && (await SA.get(`/support/tickets?category=calls&user=${SU.id}`)).body.total === 0);
  check('bad filters -> 400', code(await SA.get('/support/tickets?status=maybe')) === 'VALIDATION' && code(await SA.get('/support/tickets?category=money')) === 'VALIDATION' && code(await SA.get('/support/tickets?waiting=yes')) === 'VALIDATION');
  const d0 = await SUP.get(`/support/tickets/${tk.body.id}`);
  check('detail: thread and the user', d0.body.messages?.length === 1 && d0.body.messages[0].sender === 'user' && d0.body.user?.id === SU.id && d0.body.user.phone && d0.body.hasOlder === false, d0.body);
  check('opening it marks it read for the team', (await SUP.get(`/support/tickets?user=${SU.id}`)).body.items?.[0]?.unreadCount === 0);
  check('unknown ticket -> 404', (await SA.get('/support/tickets/tkt_99999999')).status === 404);
  check('empty reply -> 400', code(await SUP.post(`/support/tickets/${tk.body.id}/messages`, { text: ' ' })) === 'VALIDATION');
  const rep1 = await SUP.post(`/support/tickets/${tk.body.id}/messages`, { text: 'Sorry! We are checking your payment.' });
  check('support replies', rep1.status === 200 && rep1.body.messages.at(-1)?.sender === 'admin' && rep1.body.messages.at(-1).admin?.name === 'Smoke support' && rep1.body.ticket.waitingForReply === false, rep1.body.messages?.at(-1));
  // No Firebase key in tests: the server says so. With a key, this user has no phone registered.
  check('reply says what happened to the push', rep1.body.push?.status === (env.firebaseServiceAccountPath ? 'no_device' : 'not_configured'), rep1.body.push);
  const live = await sSU.waitFor('support.message', (p) => p.ticketId === tk.body.id && p.message.sender === 'admin');
  check('user gets the reply on the socket as "SJoy Support"', live?.message.senderName === 'SJoy Support' && !('admin' in live.message), live);
  const uT = (await api('GET', `/support/tickets/${tk.body.id}`, { token: SU.token })).body;
  check('user sees 1 unread reply', uT.unreadCount === 1 && uT.lastMessage.sender === 'admin', uT);
  const uN = (await api('GET', '/notifications', { token: SU.token })).body.items?.[0];
  check('notification list: support.reply with ticketId', uN?.type === 'support.reply' && uN.data.ticketId === tk.body.id && uN.title === 'Reply from SJoy Support', uN);
  await api('POST', `/support/tickets/${tk.body.id}/read`, { token: SU.token });
  check('user read it', (await api('GET', `/support/tickets/${tk.body.id}`, { token: SU.token })).body.unreadCount === 0);
  await api('POST', `/support/tickets/${tk.body.id}/messages`, { token: SU.token, body: { text: 'Thanks, order ord_9' } });
  check('user wrote again: waiting again', (await SA.get(`/support/tickets?user=${SU.id}`)).body.items?.[0]?.waitingForReply === true);
  const cl = await MOD.post(`/support/tickets/${tk.body.id}/close`);
  check('moderator closes it', cl.status === 200 && cl.body.ticket.status === 'closed' && cl.body.ticket.closedBy === 'admin' && cl.body.ticket.closedByAdmin?.name === 'Smoke moderator', cl.body.ticket);
  check('user gets support.ticket closed', (await sSU.waitFor('support.ticket', (p) => p.ticket.id === tk.body.id && p.ticket.status === 'closed')) !== null);
  check('notification list: support.closed', (await api('GET', '/notifications', { token: SU.token })).body.items?.[0]?.type === 'support.closed');
  check('close again -> 409', code(await MOD.post(`/support/tickets/${tk.body.id}/close`)) === 'INVALID_STATE');
  check('close logged', (await SA.get(`/audit-logs?target=${tk.body.id}&action=support.close`)).body.total === 1);
  const ro = await FIN.post(`/support/tickets/${tk.body.id}/reopen`);
  check('finance reopens it', ro.body.ticket?.status === 'open' && ro.body.ticket.closedAt === null, ro.body.ticket);
  check('reopen logged', (await SA.get(`/audit-logs?target=${tk.body.id}&action=support.reopen`)).body.total === 1);
  await SA.post(`/support/tickets/${tk.body.id}/close`);
  await api('PATCH', '/me/settings', { token: SU.token, body: { pushEnabled: false } });
  const repOff = await SA.post(`/support/tickets/${tk.body.id}/messages`, { text: 'One more thing: your coins are added now.' });
  check('push turned off: the reply says so, and it is still in the notification list', repOff.body.push?.status === 'push_off' && repOff.body.push.devices === 0 && (await api('GET', '/notifications', { token: SU.token })).body.items?.[0]?.type === 'support.reply', repOff.body.push);
  check('a reply to a closed ticket opens it again', (await api('GET', `/support/tickets/${tk.body.id}`, { token: SU.token })).body.status === 'open');
  check('closed and all lists', (await SA.get(`/support/tickets?status=all&user=${SU.id}`)).body.total === 1 && (await SA.get(`/support/tickets?status=closed&user=${SU.id}`)).body.total === 0);
  sSU.socket.close();

  section('Notifications (admin)');
  const N1 = await appLogin(`Smoke Notify A ${RUN}`);
  const N2 = await appLogin(`Smoke Notify B ${RUN}`);
  const sN1 = connect(N1.token);
  await sN1.ready;
  await api('PUT', '/me/device', { token: N1.token, body: { token: `smoke-notify-${RUN}`, platform: 'android' } });
  await api('PATCH', '/me/settings', { token: N2.token, body: { pushEnabled: false } });
  const nBody = (extra) => ({ audience: 'chosen', userIds: [N1.id], title: `Hello ${RUN}`, message: 'New gifts are here', ...extra });
  check('finance cannot send -> 403', (await FIN.post('/notifications', nBody())).status === 403);
  check('moderator cannot see the list -> 403', (await MOD.get('/notifications')).status === 403);
  const aud = await SUP.get('/notifications/audiences');
  check(
    'group sizes (active accounts) and push readiness',
    aud.status === 200 && aud.body.everyone === aud.body.hosts + aud.body.users && aud.body.everyone > 0 && aud.body.pushReady === !!env.firebaseServiceAccountPath,
    aud.body,
  );
  const deletedRow = await db('users').where({ status: 'deleted' }).first('id');
  const bad = [
    ['no subject', nBody({ title: '  ' })],
    ['subject too long', nBody({ title: 'x'.repeat(101) })],
    ['no message', nBody({ message: '' })],
    ['message too long', nBody({ message: 'x'.repeat(501) })],
    ['nobody chosen', nBody({ userIds: [] })],
    ['not a user id', nBody({ userIds: ['abc'] })],
    ['unknown account', nBody({ userIds: ['usr_99999999'] })],
    ['more than 100', nBody({ userIds: Array.from({ length: 101 }, (_, i) => `usr_${i + 1}`) })],
    ['group without confirm', { audience: 'hosts', title: 'Hi', message: 'Hi' }],
    ['group with userIds', { audience: 'hosts', userIds: [N1.id], title: 'Hi', message: 'Hi', confirm: true }],
    ['unknown audience', nBody({ audience: 'vips' })],
    ...(deletedRow ? [['deleted account', nBody({ userIds: [`usr_${deletedRow.id}`] })]] : []),
  ];
  for (const [name, body] of bad) check(`${name} -> 400`, code(await SUP.post('/notifications', body)) === 'VALIDATION');

  const s1 = await SUP.post('/notifications', nBody({ userIds: [N2.id, N1.id, N1.id] }));
  const n1 = s1.body.notification;
  check(
    'support sends to 2 chosen people (sent before the answer)',
    s1.status === 200 && n1?.status === 'sent' && n1.audience === 'chosen' && n1.recipients === 2 && n1.done === 2 && n1.admin?.name === 'Smoke support' && !!n1.finishedAt,
    s1.body,
  );
  check('the chosen people come back, in id order', s1.body.users?.map((u) => u.id).join() === [N1.id, N2.id].sort((a, b) => numId(a) - numId(b)).join(), s1.body.users);
  // N2 turned push off. N1 has a phone whose token Firebase refuses (or no Firebase key in tests).
  check('push counts per person', n1?.push.off === 1 && n1.push.failed === 1 && n1.push.noPhone === 0 && n1.push.sent === 0, n1?.push);
  const live1 = await sN1.waitFor('notification.new', (p) => p.notification.type === 'announcement' && p.notification.title === `Hello ${RUN}`);
  check('open app gets notification.new', !!live1 && live1.notification.body === 'New gifts are here' && live1.unreadCount >= 1, live1);
  for (const [who, u] of [['A', N1], ['B (push off)', N2]]) {
    const top = (await api('GET', '/notifications', { token: u.token })).body.items?.[0];
    check(`${who} has it in the notification list`, top?.type === 'announcement' && top.title === `Hello ${RUN}` && top.body === 'New gifts are here' && top.readAt === null, top);
  }
  check('in the sent list', (await SA.get('/notifications')).body.items?.[0]?.id === n1?.id);
  const d1 = await SA.get(`/notifications/${n1?.id}`);
  check('detail with the chosen people', d1.status === 200 && d1.body.users?.length === 2 && d1.body.notification.title === `Hello ${RUN}`, d1.body);
  check('unknown notification -> 404', (await SA.get('/notifications/bc_99999999')).status === 404 && (await SA.get('/notifications/abc')).status === 404);
  const nAudit = (await SA.get(`/audit-logs?target=${n1?.id}&action=notification.send`)).body.items?.[0];
  check('send logged', nAudit?.details?.audience === 'chosen' && nAudit.details.recipients === 2 && nAudit.admin?.name === 'Smoke support', nAudit);
  check('a suspended account can be chosen', await (async () => {
    await SA.post(`/users/${N2.id}/status`, { status: 'suspended', reason: 'Smoke notify test' });
    const r = await SUP.post('/notifications', nBody({ userIds: [N2.id], title: `Suspended ${RUN}` }));
    await SA.post(`/users/${N2.id}/status`, { status: 'active', reason: 'Smoke notify test done' });
    return r.status === 200 && r.body.notification.recipients === 1;
  })());

  const hostsNow = (await SUP.get('/notifications/audiences')).body.hosts;
  const g = await SA.post('/notifications', { audience: 'hosts', title: `Hosts ${RUN}`, message: 'Hello hosts', confirm: true });
  check('group send answers at once', g.status === 200 && ['sending', 'sent'].includes(g.body.notification?.status) && g.body.notification.recipients === hostsNow && g.body.users?.length === 0, g.body);
  let gDone = g.body.notification;
  for (let i = 0; i < 40 && gDone?.status !== 'sent'; i++) {
    await sleep(500);
    gDone = (await SA.get(`/notifications/${g.body.notification.id}`)).body.notification;
  }
  const gPush = gDone ? gDone.push.sent + gDone.push.off + gDone.push.noPhone + gDone.push.failed : -1;
  check('group finishes: every host has it', gDone?.status === 'sent' && gDone.done === hostsNow && gPush === hostsNow, gDone);
  const gRows = await db('notifications').where({ broadcast_id: numId(g.body.notification.id) });
  const hostIds = new Set(await db('users').whereIn('id', gRows.map((r) => r.user_id)).where({ host_verification: 'approved', status: 'active' }).pluck('id'));
  check('only active hosts got the group one, once each', gRows.length === hostsNow && hostIds.size === hostsNow && !gRows.some((r) => r.user_id === numId(N1.id)));
  check('group send logged', (await SA.get(`/audit-logs?target=${g.body.notification.id}&action=notification.send`)).body.items?.[0]?.details?.audience === 'hosts');
  sN1.socket.close();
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
