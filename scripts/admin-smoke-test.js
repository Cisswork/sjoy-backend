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
  patch: (p, body = {}) => api('PATCH', `/admin${p}`, { token, body }),
});
const numId = (publicId) => Number(publicId.split('_')[1]);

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

  await phase2({ SA, SUP, MOD, FIN: adminApi(await adminLogin(finA)), superA, finA, H, U, order, pkgId: pkgs.body.items[0].id });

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
