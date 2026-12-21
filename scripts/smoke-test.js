// End-to-end check of the whole API against a running dev server.
// Start the server with short timers first, e.g. (PowerShell):
//   $env:BILLING_INTERVAL_SECONDS=3; $env:RING_TIMEOUT_SECONDS=4; npm start
// then: npm run smoke
// Creates throwaway accounts in the dev database. Never run against production.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { io } from 'socket.io-client';

dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env'), quiet: true });

const BASE = process.env.SMOKE_BASE_URL ?? `http://localhost:${process.env.PORT ?? 3115}`;
const DEV_KEY = process.env.DEV_ROUTES_KEY;
const OTP = process.env.OTP_DEV_CODE;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
const failures = [];
let originalConfig = null;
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

async function api(method, p, { token, body, form, dev } = {}) {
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
// With AGORA_* set: a real Agora token (AccessToken2 starts with 007). Without: provider pending, empty token.
const rtcOk = (r, channel, uid) =>
  r.channel === channel &&
  r.uid === uid &&
  !Number.isNaN(Date.parse(r.expiresAt)) &&
  (r.provider === 'agora' ? r.token.startsWith('007') && /^[0-9a-f]{32}$/i.test(r.appId) : r.provider === 'pending' && r.token === '' && r.appId === null);
const shortRtc = (r) => ({ ...r, token: r?.token ? `${r.token.slice(0, 10)}...` : r?.token });
const randPhone = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

async function login(phone = randPhone()) {
  const p = { countryIso: 'IN', dialCode: '91', phone };
  const s = await api('POST', '/auth/otp/send', { body: p });
  if (s.status !== 200) throw new Error(`otp send failed ${JSON.stringify(s.body)}`);
  const v = await api('POST', '/auth/otp/verify', { body: { ...p, code: OTP, acceptTerms: true } });
  if (v.status !== 200) throw new Error(`otp verify failed ${JSON.stringify(v.body)}`);
  return { token: v.body.accessToken, refresh: v.body.refreshToken, id: v.body.account.id, phone, isNewUser: v.body.isNewUser };
}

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
  return { socket, events, ready, waitFor };
}

function adtsAudio(seconds) {
  const frames = Math.round((seconds * 44100) / 1024);
  const len = 17;
  const out = [];
  for (let i = 0; i < frames; i++) {
    out.push(
      Buffer.from([0xff, 0xf1, 0x50, (1 << 6) | ((len >> 11) & 3), (len >> 3) & 0xff, ((len & 7) << 5) | 0x1f, 0xfc]),
      Buffer.alloc(10),
    );
  }
  return Buffer.concat(out);
}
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

async function waitUntil(fn, ms = 10000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const v = await fn();
    if (v) return v;
    await sleep(300);
  }
  return null;
}

// A logged-in account with a name and the 18+ confirmation (ready for calls, rooms, gifts).
async function readyUser(name) {
  const u = await login();
  await api('PATCH', '/me', { token: u.token, body: { displayName: name } });
  await api('POST', '/me/age-confirmation', { token: u.token, body: { confirmed: true } });
  return u;
}

// A ready account with an active VIP membership (paid through the dev route).
async function vipUser(name = 'Vip') {
  const u = await readyUser(name);
  const o = await api('POST', '/vip/orders', { token: u.token });
  await api('POST', `/dev/payments/orders/${o.body.id}/mark-paid`, { dev: true });
  return u;
}

// Events that arrived after index `from`.
const eventsSince = (s, from, event, pred = () => true) => s.events.slice(from).filter((e) => e.event === event && pred(e.payload));

async function main() {
  if (!OTP || !DEV_KEY) throw new Error('Smoke test needs OTP_DEV_CODE and DEV_ROUTES_KEY in .env');

  section('Public');
  check('GET /health', (await api('GET', '/health')).status === 200);
  const cfg = await api('GET', '/config');
  originalConfig = cfg.body;
  check('GET /config', cfg.status === 200 && cfg.body.hostSharePercent + cfg.body.platformSharePercent === 100, cfg.body);
  check(
    'config has room limit, VIP seats and legal links',
    ['roomListenerLimit', 'roomVipSeats', 'termsUrl', 'privacyUrl', 'guidelinesUrl', 'supportEmail'].every((k) => k in cfg.body),
    cfg.body,
  );

  section('Auth validation');
  const bad = async (body) => code(await api('POST', '/auth/otp/send', { body }));
  check('phone starting with 5 rejected', (await bad({ countryIso: 'IN', dialCode: '91', phone: '5876543210' })) === 'VALIDATION');
  check('dialCode mismatch rejected', (await bad({ countryIso: 'IN', dialCode: '1', phone: '9876543210' })) === 'VALIDATION');
  check('fake country rejected', (await bad({ countryIso: 'XX', dialCode: '91', phone: '9876543210' })) === 'VALIDATION');
  check('leading 0 rejected', (await bad({ countryIso: 'GB', dialCode: '44', phone: '07911123456' })) === 'VALIDATION');
  check('US number accepted', (await api('POST', '/auth/otp/send', { body: { countryIso: 'US', dialCode: '1', phone: '2025550143' } })).status === 200);
  const wrongPhone = randPhone();
  await api('POST', '/auth/otp/send', { body: { countryIso: 'IN', dialCode: '91', phone: wrongPhone } });
  const wrong = await api('POST', '/auth/otp/verify', { body: { countryIso: 'IN', dialCode: '91', phone: wrongPhone, code: OTP === '000000' ? '111111' : '000000' } });
  check('wrong code -> OTP_INVALID', code(wrong) === 'OTP_INVALID', wrong.body);
  // 12 wrong guesses at once: exactly 5 may be checked, the rest must be refused.
  const raceP = { countryIso: 'IN', dialCode: '91', phone: randPhone() };
  await api('POST', '/auth/otp/send', { body: raceP });
  const guesses = await Promise.all(
    Array.from({ length: 12 }, (_, i) => api('POST', '/auth/otp/verify', { body: { ...raceP, code: String(100000 + i) === OTP ? '999998' : String(100000 + i) } })),
  );
  const guessCodes = guesses.map(code);
  check('parallel guesses: only 5 checked', guessCodes.filter((c) => c === 'OTP_INVALID').length === 5 && guessCodes.filter((c) => c === 'TOO_MANY_REQUESTS').length === 7, guessCodes);
  check('right code after 5 wrong -> 429', code(await api('POST', '/auth/otp/verify', { body: { ...raceP, code: OTP, acceptTerms: true } })) === 'TOO_MANY_REQUESTS');
  check('no token -> 401', (await api('GET', '/me')).status === 401);

  section('Accounts');
  const A = await login();
  const H = await login();
  const C = await login();
  const me = await api('GET', '/me', { token: A.token });
  check('GET /me', me.status === 200 && me.body.coinBalance === 0 && me.body.hostVerification === 'none', me.body);
  check('new account: gender and ageConfirmedAt null, dates set', me.body.gender === null && me.body.ageConfirmedAt === null && !!Date.parse(me.body.createdAt) && !!Date.parse(me.body.updatedAt), me.body);
  check('first login: isNewUser true', A.isNewUser === true);
  const again = await login(A.phone);
  check('relogin same phone = same account, isNewUser false', again.id === A.id && again.isNewUser === false, again);
  check('call before name/age -> AGE_NOT_CONFIRMED', code(await api('POST', '/calls', { token: A.token, body: { calleeId: H.id, type: 'voice' } })) === 'AGE_NOT_CONFIRMED');
  for (const [u, name] of [[A, 'Asha'], [H, 'Maya'], [C, 'Ria']]) {
    await api('PATCH', '/me', { token: u.token, body: { displayName: name, bio: 'Hello' } });
    await api('POST', '/me/age-confirmation', { token: u.token, body: { confirmed: true } });
  }
  check('blank displayName rejected', code(await api('PATCH', '/me', { token: A.token, body: { displayName: '   ' } })) === 'VALIDATION');
  check('age confirmed=false rejected', code(await api('POST', '/me/age-confirmation', { token: A.token, body: { confirmed: false } })) === 'VALIDATION');
  const confirmedAt = (await api('GET', '/me', { token: A.token })).body.ageConfirmedAt;
  await sleep(20);
  const reconfirm = await api('POST', '/me/age-confirmation', { token: A.token, body: { confirmed: true } });
  check('ageConfirmedAt set and kept on a second confirm', !!Date.parse(confirmedAt) && reconfirm.body.ageConfirmedAt === confirmedAt, [confirmedAt, reconfirm.body.ageConfirmedAt]);
  const gSet = await api('PATCH', '/me', { token: A.token, body: { gender: 'female' } });
  check('gender saved', gSet.status === 200 && gSet.body.gender === 'female' && gSet.body.displayName === 'Asha', gSet.body);
  check('bad gender rejected', code(await api('PATCH', '/me', { token: A.token, body: { gender: 'robot' } })) === 'VALIDATION');
  check('gender null clears it', (await api('PATCH', '/me', { token: A.token, body: { gender: null } })).body.gender === null);
  const av = await api('POST', '/me/avatar', { token: A.token, form: fileForm({}, { file: [PNG, 'a.png', 'image/png'] }) });
  check('avatar upload', av.status === 200 && av.body.avatarUrl.includes('/uploads/avatars/'), av.body);
  const avFile = await fetch(av.body.avatarUrl);
  check('avatar is served', avFile.status === 200);
  check('avatar must be an image', code(await api('POST', '/me/avatar', { token: A.token, form: fileForm({}, { file: [PDF, 'a.png', 'image/png'] }) })) === 'VALIDATION');
  check('device token', (await api('PUT', '/me/device', { token: A.token, body: { token: `fcm-${A.id}`, platform: 'android' } })).body?.ok === true);

  section('Legal pages and Terms');
  const pagesList = await api('GET', '/pages');
  const slugs = ['terms', 'privacy', 'guidelines', 'host-agreement', 'delete-account'];
  check('five pages, each with a web page url and a version', JSON.stringify(pagesList.body.items?.map((p) => p.slug)) === JSON.stringify(slugs) && pagesList.body.items.every((p) => p.url.endsWith(`/pages/${p.slug}`) && p.version >= 1 && p.title), pagesList.body);
  const termsPage = await api('GET', '/pages/terms');
  check('page JSON has html, no login needed', termsPage.status === 200 && termsPage.body.html.includes('<h2>') && !termsPage.body.html.includes('<script'), termsPage.body.title);
  check('unknown page -> 404', (await api('GET', '/pages/nope')).status === 404);
  const webPage = await fetch(`${BASE}/pages/delete-account`);
  const webHtml = await webPage.text();
  check('web page for the WebView: HTML, strict CSP', webPage.status === 200 && /text\/html/.test(webPage.headers.get('content-type')) && /default-src 'none'/.test(webPage.headers.get('content-security-policy')) && webHtml.includes('<h1>Delete Your Account</h1>') && !webHtml.includes('<script'));
  check('unknown web page -> 404', (await fetch(`${BASE}/pages/nope`)).status === 404);
  check('config has all page links and versions', ['termsUrl', 'privacyUrl', 'guidelinesUrl', 'hostAgreementUrl', 'deleteAccountUrl'].every((k) => cfg.body[k]?.startsWith('http')) && cfg.body.termsVersion >= 1 && cfg.body.hostAgreementVersion >= 1, cfg.body);
  const newP = { countryIso: 'IN', dialCode: '91', phone: randPhone() };
  await api('POST', '/auth/otp/send', { body: newP });
  const noTerms = await api('POST', '/auth/otp/verify', { body: { ...newP, code: OTP } });
  check('sign-up without accepting the Terms -> TERMS_NOT_ACCEPTED', noTerms.status === 400 && code(noTerms) === 'TERMS_NOT_ACCEPTED', noTerms.body);
  const withTerms = await api('POST', '/auth/otp/verify', { body: { ...newP, code: OTP, acceptTerms: true } });
  check('same code works once accepted', withTerms.status === 200 && withTerms.body.isNewUser === true, withTerms.body);
  const accepted = withTerms.body.account;
  check('acceptance saved on the account', accepted.termsAcceptedVersion === cfg.body.termsVersion && !!Date.parse(accepted.termsAcceptedAt) && accepted.mustAcceptTerms === false, accepted);
  await api('POST', '/auth/otp/send', { body: newP });
  check('existing account logs in without the box', (await api('POST', '/auth/otp/verify', { body: { ...newP, code: OTP } })).status === 200);
  check('acceptTerms must be a boolean', code(await api('POST', '/auth/otp/verify', { body: { ...newP, code: OTP, acceptTerms: 'yes' } })) === 'VALIDATION');
  const tA = withTerms.body.accessToken;
  check('accept again: accepted must be true', code(await api('POST', '/me/terms-acceptance', { token: tA, body: { accepted: false } })) === 'VALIDATION');
  const reAccept = await api('POST', '/me/terms-acceptance', { token: tA, body: { accepted: true } });
  check('accepting the same version keeps the first time', reAccept.status === 200 && reAccept.body.termsAcceptedAt === accepted.termsAcceptedAt, reAccept.body);
  check('/me shows it', (await api('GET', '/me', { token: A.token })).body.mustAcceptTerms === false);

  section('Push tokens');
  // The dev push test reports how many logged-in devices a user has (no Firebase key on the test server).
  const devices = async (u) => (await api('POST', '/dev/push/test', { dev: true, body: { userId: u.id } })).body.devices;
  const saveToken = (u, t, platform = 'android') => api('PUT', '/me/device', { token: u.token, body: { token: t, platform } });
  const P1 = await readyUser('Pushy');
  check('no device before saving a token', (await devices(P1)) === 0);
  check('save token', (await saveToken(P1, `tok-a-${P1.id}`)).body?.ok === true && (await devices(P1)) === 1);
  check('saving it again keeps one', (await saveToken(P1, `tok-a-${P1.id}`)).body?.ok === true && (await devices(P1)) === 1);
  check('a refreshed token replaces the old one', (await saveToken(P1, `tok-b-${P1.id}`)).status === 200 && (await devices(P1)) === 1);
  const P2 = await login(P1.phone); // same account, second phone
  await saveToken(P2, `tok-c-${P1.id}`, 'ios');
  check('two logins, two devices', (await devices(P1)) === 2);
  check('stop push on one device', (await api('DELETE', '/me/device', { token: P2.token })).body?.ok === true && (await devices(P1)) === 1);
  await saveToken(P2, `tok-c-${P1.id}`, 'ios');
  await api('POST', '/auth/logout', { token: P2.token });
  check('logout removes that device', (await devices(P1)) === 1);
  const Q = await readyUser('Quinn');
  await saveToken(Q, `tok-b-${P1.id}`);
  check('a token used by another account moves to the new one', (await devices(P1)) === 0 && (await devices(Q)) === 1);
  const Sp = await readyUser('Spen');
  await api('POST', `/dev/users/${Sp.id}/status`, { dev: true, body: { status: 'suspended' } });
  check('a suspended account can still save its token', (await saveToken(Sp, `tok-s-${Sp.id}`)).body?.ok === true && (await devices(Sp)) === 1);
  check('token without platform -> 400', code(await api('PUT', '/me/device', { token: Q.token, body: { token: 'x' } })) === 'VALIDATION');
  check('bad platform -> 400', code(await saveToken(Q, 'x', 'windows')) === 'VALIDATION');
  check('token over 512 -> 400', code(await saveToken(Q, 'x'.repeat(513))) === 'VALIDATION');
  check('device routes need login', (await api('PUT', '/me/device', { body: { token: 'x', platform: 'ios' } })).status === 401);
  const tp = await api('POST', '/dev/push/test', { dev: true, body: { userId: Q.id, title: 'Hi', body: 'Test' } });
  check('dev push test reports the result', tp.status === 200 && tp.body.firebase === false && tp.body.devices === 1 && tp.body.sent === 0, tp.body);
  check('dev push test: unknown user -> 404', code(await api('POST', '/dev/push/test', { dev: true, body: { userId: 'usr_99999999' } })) === 'NOT_FOUND');
  check('dev push test: no user -> 400', code(await api('POST', '/dev/push/test', { dev: true, body: {} })) === 'VALIDATION');
  check('dev push test needs the dev key', (await api('POST', '/dev/push/test', { body: { userId: Q.id } })).status === 401);

  section('Host verification');
  const docs = (extra = {}) => ({ identity: [PNG, 'id.png', 'image/png'], ageProof: [PDF, 'p.pdf', 'application/pdf'], ...extra });
  const applyAs = (u, fields, files = docs()) => api('POST', '/host/verification', { token: u.token, form: fileForm({ agreementAccepted: 'true', ...fields }, files) });
  check('not approved -> availability 403', code(await api('PATCH', '/host/availability', { token: H.token, body: { availability: 'online' } })) === 'HOST_NOT_APPROVED');
  const fresh = await login();
  check('apply without a name -> PROFILE_INCOMPLETE', code(await applyAs(fresh, { age: 24, fullName: 'New Person' })) === 'PROFILE_INCOMPLETE');
  await api('PATCH', '/me', { token: fresh.token, body: { displayName: 'Newbie' } });
  check('apply before 18+ confirmation -> AGE_NOT_CONFIRMED', code(await applyAs(fresh, { age: 24, fullName: 'New Person' })) === 'AGE_NOT_CONFIRMED');
  check('apply under 18 rejected', code(await applyAs(H, { age: 17, fullName: 'Maya R' })) === 'VALIDATION');
  check('apply over 80 rejected', code(await applyAs(H, { age: 81, fullName: 'Maya R' })) === 'VALIDATION');
  check('one-letter name rejected', code(await applyAs(H, { age: 24, fullName: 'M' })) === 'VALIDATION');
  const noAgreement = await applyAs(H, { age: 24, fullName: 'Maya Rao', agreementAccepted: '' });
  check('apply without ticking the Host Agreement -> 400', code(noAgreement) === 'VALIDATION' && /Host Agreement/.test(noAgreement.body.error.message), noAgreement.body);
  check('agreement acceptance before applying -> 409', code(await api('POST', '/host/agreement-acceptance', { token: H.token, body: { accepted: true } })) === 'INVALID_STATE');
  const beforeApply = (await api('GET', '/host/verification', { token: H.token })).body;
  check('no application: nothing to accept yet', beforeApply.status === 'none' && beforeApply.mustAcceptAgreement === false && beforeApply.agreementVersion === null, beforeApply);
  check('name over 64 rejected', code(await applyAs(H, { age: 24, fullName: 'M'.repeat(65) })) === 'VALIDATION');
  check('bad gender rejected', code(await applyAs(H, { age: 24, fullName: 'Maya Rao', gender: 'robot' })) === 'VALIDATION');
  // A 6 MB ID photo: over the old 5 MB limit, under the new 8 MB one.
  const bigPng = Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]);
  const apply = await applyAs(H, { age: 24, fullName: 'Maya Rao', gender: 'female' }, docs({ identity: [bigPng, 'id.png', 'image/png'] }));
  check('apply as host (6 MB ID, gender) -> pending', apply.status === 200 && apply.body.status === 'pending' && apply.body.gender === 'female' && apply.body.reviewedAt === null, apply.body);
  check('Host Agreement accepted with the application', apply.body.agreementVersion === cfg.body.hostAgreementVersion && !!Date.parse(apply.body.agreementAcceptedAt) && apply.body.mustAcceptAgreement === false && apply.body.currentAgreementVersion === cfg.body.hostAgreementVersion, apply.body);
  check('agreement acceptance again: same version, no change', (await api('POST', '/host/agreement-acceptance', { token: H.token, body: { accepted: true } })).body.agreementAcceptedAt === apply.body.agreementAcceptedAt);
  check('apply again while pending -> 409 ALREADY_PENDING', code(await applyAs(H, { age: 24, fullName: 'Maya' }, docs({ ageProof: [PNG, 'p.png', 'image/png'] }))) === 'ALREADY_PENDING');
  check('verification status', (await api('GET', '/host/verification', { token: H.token })).body.status === 'pending');
  check('dev route needs key', (await api('POST', `/dev/hosts/${H.id}/approve`)).status === 401);
  const sApplicant = connect(H.token);
  await sApplicant.ready;
  check('dev approve', (await api('POST', `/dev/hosts/${H.id}/approve`, { dev: true })).body.status === 'approved');
  check('host got host.verification approved', !!(await sApplicant.waitFor('host.verification', (p) => p.status === 'approved' && !('rejectReason' in p))));
  check('host got notification.new for the approval', !!(await sApplicant.waitFor('notification.new', (p) => p.notification?.type === 'host.approved' && p.notification.readAt === null && p.unreadCount >= 1)));
  sApplicant.socket.close();
  const approvedV = (await api('GET', '/host/verification', { token: H.token })).body;
  check('approved: reviewedAt set, /me in step', !!Date.parse(approvedV.reviewedAt) && (await api('GET', '/me', { token: H.token })).body.hostVerification === 'approved', approvedV);
  check('apply when approved -> 409 ALREADY_APPROVED', code(await applyAs(H, { age: 24, fullName: 'Maya Rao' })) === 'ALREADY_APPROVED');

  await api('POST', '/me/age-confirmation', { token: fresh.token, body: { confirmed: true } });
  const tooBig = Buffer.concat([PNG, Buffer.alloc(9 * 1024 * 1024)]);
  check('ID over 8 MB rejected', code(await applyAs(fresh, { age: 30, fullName: 'New Person' }, docs({ identity: [tooBig, 'id.png', 'image/png'] }))) === 'VALIDATION');
  check('apply without gender works', (await applyAs(fresh, { age: 30, fullName: 'New Person' })).body?.gender === null);
  const sF = connect(fresh.token);
  await sF.ready;
  await api('POST', `/dev/hosts/${fresh.id}/reject`, { dev: true, body: { reason: 'ID photo unclear' } });
  check('applicant got host.verification rejected with the reason', !!(await sF.waitFor('host.verification', (p) => p.status === 'rejected' && p.rejectReason === 'ID photo unclear')));
  sF.socket.close();
  check('rejected: can apply again', (await applyAs(fresh, { age: 30, fullName: 'New Person' })).body?.status === 'pending');
  const online = await api('PATCH', '/host/availability', { token: H.token, body: { availability: 'online' } });
  check('host goes online', online.body.availability === 'online', online.body);
  check('app cannot send busy', code(await api('PATCH', '/host/availability', { token: H.token, body: { availability: 'busy' } })) === 'VALIDATION');

  section('Host list');
  const hosts = await api('GET', '/hosts?availability=online&limit=50', { token: A.token });
  const listed = hosts.body.items?.find((h) => h.id === H.id);
  check('host list has the new host', !!listed && listed.isHost === true && !('phone' in listed), hosts.body);
  check('host detail', (await api('GET', `/hosts/${H.id}`, { token: A.token })).body.displayName === 'Maya');
  check('non-host detail -> 404', (await api('GET', `/hosts/${C.id}`, { token: A.token })).status === 404);
  check('bad limit -> 400', (await api('GET', '/hosts?limit=500', { token: A.token })).status === 400);
  check('host item: gender, countryIso, isFavorite', 'gender' in listed && listed.countryIso === 'IN' && listed.isFavorite === false, listed);
  check('host item: age from the host application', listed.age === 24, listed);
  await api('PATCH', '/me', { token: H.token, body: { gender: 'female' } });
  const byGender = await api('GET', '/hosts?gender=female&limit=50', { token: A.token });
  check('gender filter keeps her', byGender.body.items.some((h) => h.id === H.id) && byGender.body.items.every((h) => h.gender === 'female'), byGender.body);
  check('gender=male leaves her out', !(await api('GET', '/hosts?gender=male&limit=50', { token: A.token })).body.items.some((h) => h.id === H.id));
  check('bad gender filter -> 400', code(await api('GET', '/hosts?gender=robot', { token: A.token })) === 'VALIDATION');
  check('empty filter = no filter', (await api('GET', '/hosts?gender=&q=&limit=50', { token: A.token })).body.items.some((h) => h.id === H.id));
  const found = await api('GET', '/hosts?q=mAy&limit=50', { token: A.token });
  check('search: part of the name, any case', found.body.items.some((h) => h.id === H.id) && found.body.items.every((h) => /may/i.test(h.displayName)), found.body);
  check('search with no match', (await api('GET', '/hosts?q=zzqqxxnobody', { token: A.token })).body.items.length === 0);
  check('search treats % as text', (await api('GET', `/hosts?q=${encodeURIComponent('%')}&limit=50`, { token: A.token })).body.items.every((h) => h.displayName.includes('%')));
  check('search over 32 characters -> 400', code(await api('GET', `/hosts?q=${'a'.repeat(33)}`, { token: A.token })) === 'VALIDATION');
  check('search + availability together', (await api('GET', '/hosts?q=maya&availability=offline&limit=50', { token: A.token })).body.items.every((h) => h.availability === 'offline'));
  const detail = await api('GET', `/hosts/${H.id}`, { token: A.token });
  check('host detail: totalCalls 0, isFavorite false, age', detail.body.totalCalls === 0 && detail.body.isFavorite === false && detail.body.gender === 'female' && detail.body.age === 24, detail.body);
  check('own host profile works (preview)', (await api('GET', `/hosts/${H.id}`, { token: H.token })).status === 200);

  // Favorites
  const fav = await api('POST', `/hosts/${H.id}/favorite`, { token: A.token });
  check('add favorite', fav.body.ok === true && fav.body.isFavorite === true, fav.body);
  check('add favorite again is fine', (await api('POST', `/hosts/${H.id}/favorite`, { token: A.token })).body.isFavorite === true);
  check('list item isFavorite', (await api('GET', '/hosts?limit=50', { token: A.token })).body.items.find((h) => h.id === H.id)?.isFavorite === true);
  check('detail isFavorite', (await api('GET', `/hosts/${H.id}`, { token: A.token })).body.isFavorite === true);
  check('someone else does not see it as favorite', (await api('GET', `/hosts/${H.id}`, { token: C.token })).body.isFavorite === false);
  check('favorite a non-host -> 404', code(await api('POST', `/hosts/${C.id}/favorite`, { token: A.token })) === 'NOT_FOUND');
  check('favorite yourself -> 400', code(await api('POST', `/hosts/${H.id}/favorite`, { token: H.token })) === 'VALIDATION');
  check('favorite bad id -> 404', code(await api('POST', '/hosts/usr_x/favorite', { token: A.token })) === 'NOT_FOUND');
  const otherHost = (await api('GET', '/hosts?limit=50', { token: A.token })).body.items.find((h) => h.id !== H.id);
  if (otherHost) {
    await sleep(5);
    await api('POST', `/hosts/${otherHost.id}/favorite`, { token: A.token });
    const p1 = await api('GET', '/hosts/favorites?limit=1', { token: A.token });
    check('favorites: newest first, paged', p1.body.items[0]?.id === otherHost.id && !!p1.body.nextCursor, p1.body);
    const p2 = await api('GET', `/hosts/favorites?limit=1&cursor=${p1.body.nextCursor}`, { token: A.token });
    check('favorites: second page (with age)', p2.body.items[0]?.id === H.id && p2.body.items[0].isFavorite === true && p2.body.items[0].age === 24, p2.body);
    const un = await api('DELETE', `/hosts/${otherHost.id}/favorite`, { token: A.token });
    check('remove favorite', un.body.ok === true && un.body.isFavorite === false, un.body);
    check('remove again is fine', (await api('DELETE', `/hosts/${otherHost.id}/favorite`, { token: A.token })).status === 200);
  }
  const favList = await api('GET', '/hosts/favorites', { token: A.token });
  check('favorites list', favList.body.items.length === 1 && favList.body.items[0].id === H.id, favList.body);
  check('favorites bad cursor -> 400', code(await api('GET', '/hosts/favorites?cursor=bad', { token: A.token })) === 'VALIDATION');

  section('Coins');
  check('call with 0 coins -> 402', code(await api('POST', '/calls', { token: A.token, body: { calleeId: H.id, type: 'voice' } })) === 'INSUFFICIENT_COINS');
  const pkgs = await api('GET', '/coin-packages', { token: A.token });
  check('coin packages', pkgs.body.items?.length > 0, pkgs.body);
  const pkg = pkgs.body.items.find((p) => p.coins === 100) ?? pkgs.body.items[0];
  const buy = async (u) => {
    const o = await api('POST', '/payments/orders', { token: u.token, body: { purpose: 'coins', packageId: pkg.id } });
    await api('POST', `/dev/payments/orders/${o.body.id}/mark-paid`, { dev: true });
    return o;
  };
  const order = await api('POST', '/payments/orders', { token: A.token, body: { purpose: 'coins', packageId: pkg.id } });
  check('order pending', order.body.status === 'pending' && order.body.provider === 'pending', order.body);
  check('order: package, created time, not paid yet', order.body.packageId === pkg.id && order.body.vipDays === null && !!Date.parse(order.body.createdAt) && order.body.paidAt === null, order.body);
  const w0 = await api('GET', '/wallet', { token: A.token });
  check('pending purchase in wallet, balance unchanged', w0.body.coinBalance === 0 && w0.body.items[0]?.status === 'pending', w0.body);
  check('wallet row links its order and the rupees', w0.body.items[0]?.orderId === order.body.id && w0.body.items[0].amountInr === pkg.priceInr, w0.body.items[0]);
  await api('POST', `/dev/payments/orders/${order.body.id}/mark-paid`, { dev: true });
  await api('POST', `/dev/payments/orders/${order.body.id}/mark-paid`, { dev: true }); // idempotent
  const paidOrder = (await api('GET', `/payments/orders/${order.body.id}`, { token: A.token })).body;
  check('order paid, with paid time', paidOrder.status === 'paid' && !!Date.parse(paidOrder.paidAt), paidOrder);
  const w1 = await api('GET', '/wallet', { token: A.token });
  check('coins credited once', w1.body.coinBalance === pkg.coins && w1.body.items[0]?.status === 'success', w1.body);
  check('other user cannot read order', (await api('GET', `/payments/orders/${order.body.id}`, { token: C.token })).status === 404);
  check('/me shows the same balance', (await api('GET', '/me', { token: A.token })).body.coinBalance === w1.body.coinBalance);

  // Cancel and expiry, on their own account so other balances stay as they are.
  const W = await readyUser('Wally');
  const wOrder = () => api('POST', '/payments/orders', { token: W.token, body: { purpose: 'coins', packageId: pkg.id } });
  const wRow = async (orderId) => (await api('GET', '/wallet?limit=50', { token: W.token })).body.items.find((i) => i.orderId === orderId);
  const o2 = await wOrder();
  const c1 = await api('POST', `/payments/orders/${o2.body.id}/cancel`, { token: W.token });
  check('cancel an unpaid order -> failed', c1.status === 200 && c1.body.status === 'failed' && c1.body.paidAt === null, c1.body);
  check('its wallet row turns failed', (await wRow(o2.body.id))?.status === 'failed');
  check('cancel again is fine', (await api('POST', `/payments/orders/${o2.body.id}/cancel`, { token: W.token })).body?.status === 'failed');
  check('cancel a paid order -> 409', code(await api('POST', `/payments/orders/${order.body.id}/cancel`, { token: A.token })) === 'INVALID_STATE');
  check("cancel someone else's order -> 404", code(await api('POST', `/payments/orders/${o2.body.id}/cancel`, { token: C.token })) === 'NOT_FOUND');
  check('cancel a bad id -> 404', code(await api('POST', '/payments/orders/ord_x/cancel', { token: W.token })) === 'NOT_FOUND');
  await api('POST', `/dev/payments/orders/${o2.body.id}/mark-paid`, { dev: true });
  const late = (await api('GET', `/payments/orders/${o2.body.id}`, { token: W.token })).body;
  const wBal = (await api('GET', '/wallet', { token: W.token })).body.coinBalance;
  check('payment confirmed after cancel still adds the coins', late.status === 'paid' && wBal === pkg.coins && (await wRow(o2.body.id))?.status === 'success', { late, wBal });
  const expire = (hours) => api('POST', '/dev/jobs/expire-pending-orders', { dev: true, body: { asOf: new Date(Date.now() + hours * 3_600_000).toISOString() } });
  const o3 = await wOrder();
  await expire(23);
  check('unpaid order still pending before 24 hours', (await api('GET', `/payments/orders/${o3.body.id}`, { token: W.token })).body.status === 'pending');
  const e25 = await expire(25);
  check('unpaid order fails after 24 hours', e25.body.expired >= 1 && (await api('GET', `/payments/orders/${o3.body.id}`, { token: W.token })).body.status === 'failed', e25.body);
  check('its wallet row failed too, balance unchanged', (await wRow(o3.body.id))?.status === 'failed' && (await api('GET', '/wallet', { token: W.token })).body.coinBalance === pkg.coins);
  check('the expiry job again changes nothing', (await expire(25)).body.expired === 0);
  check('expiry: bad asOf -> 400', code(await api('POST', '/dev/jobs/expire-pending-orders', { dev: true, body: { asOf: 'later' } })) === 'VALIDATION');

  section('Sockets');
  const sA = connect(A.token);
  const sH = connect(H.token);
  await Promise.all([sA.ready, sH.ready]);
  check('sockets connected', sA.socket.connected && sH.socket.connected);
  const badSock = connect('nope');
  check('socket rejects bad token', await badSock.ready.then(() => false, () => true));
  badSock.socket.close();

  // host.availability reaches everyone connected.
  await Promise.all([sA.ready, sH.ready]);
  await api('PATCH', '/host/availability', { token: H.token, body: { availability: 'offline' } });
  check('host.availability offline reaches others', !!(await sA.waitFor('host.availability', (p) => p.hostId === H.id && p.availability === 'offline')));
  await api('PATCH', '/host/availability', { token: H.token, body: { availability: 'online' } });
  check('host.availability online reaches others', !!(await sA.waitFor('host.availability', (p) => p.hostId === H.id && p.availability === 'online')));

  section('Call: accept, per-minute billing, hangup');
  const call = await api('POST', '/calls', { token: A.token, body: { calleeId: H.id, type: 'voice' } });
  check('start call -> ringing, no charge', call.body.status === 'ringing' && call.body.coinsCharged === 0 && call.body.ratePerMinute === cfg.body.voiceCoinsPerMinute, call.body);
  check('host got call.incoming', !!(await sH.waitFor('call.incoming', (p) => p.id === call.body.id)));
  check('host is busy while ringing', (await api('GET', `/hosts/${H.id}`, { token: C.token })).body.availability === 'busy');
  check('second caller -> HOST_UNAVAILABLE', code(await api('POST', '/calls', { token: C.token, body: { calleeId: H.id, type: 'voice' } })) === 'HOST_UNAVAILABLE');
  check('caller cannot accept', (await api('POST', `/calls/${call.body.id}/accept`, { token: A.token })).status === 403);
  check('rtc before active -> 409', (await api('POST', `/calls/${call.body.id}/rtc`, { token: A.token })).status === 409);
  const acc = await api('POST', `/calls/${call.body.id}/accept`, { token: H.token });
  const rate = cfg.body.voiceCoinsPerMinute;
  check('accept -> active, minute 1 charged', acc.body.status === 'active' && acc.body.coinsCharged === rate, acc.body);
  check('caller got call.accepted', !!(await sA.waitFor('call.accepted', (p) => p.id === call.body.id)));
  const rtc = await api('POST', `/calls/${call.body.id}/rtc`, { token: A.token });
  check(`rtc details (${rtc.body.provider})`, rtcOk(rtc.body, call.body.id, A.id), shortRtc(rtc.body));
  const hRtc = await api('POST', `/calls/${call.body.id}/rtc`, { token: H.token });
  check('host rtc: same channel, own uid, own token', rtcOk(hRtc.body, call.body.id, H.id) && (hRtc.body.provider === 'pending' || hRtc.body.token !== rtc.body.token), shortRtc(hRtc.body));
  const twoMin = await waitUntil(async () => {
    const c = await api('GET', `/calls/${call.body.id}`, { token: A.token });
    return c.body.coinsCharged >= rate * 2 ? c.body : null;
  });
  check('server charged minute 2 on its own', !!twoMin, twoMin);
  const end = await api('POST', `/calls/${call.body.id}/end`, { token: A.token });
  check('end -> ended/hangup', end.body.status === 'ended' && end.body.endReason === 'hangup', end.body);
  check('host got call.ended', !!(await sH.waitFor('call.ended', (p) => p.id === call.body.id)));
  const charged = end.body.coinsCharged;
  const wA = await api('GET', '/wallet', { token: A.token });
  check('wallet = paid - charged', wA.body.coinBalance === pkg.coins - charged, { balance: wA.body.coinBalance, charged });
  check('one wallet row for the call', wA.body.items.filter((i) => i.type === 'call_charge').length === 1 && wA.body.items[0].coins === charged, wA.body.items);
  const hist = await api('GET', '/calls', { token: A.token });
  check('call history', hist.body.items[0]?.id === call.body.id && hist.body.items[0].durationSeconds >= 0, hist.body.items[0]);
  const perMin = Math.round((rate * cfg.body.hostSharePercent) / 100);
  const hostView = await api('GET', `/calls/${call.body.id}`, { token: H.token });
  check('host earnings on call = minutes x share', hostView.body.hostEarnings === perMin * (charged / rate), hostView.body);
  check('host back online after call', (await api('GET', `/hosts/${H.id}`, { token: C.token })).body.availability === 'online');

  section('Call: reject, cancel, missed');
  const c2 = await api('POST', '/calls', { token: A.token, body: { calleeId: H.id, type: 'video' } });
  const rej = await api('POST', `/calls/${c2.body.id}/reject`, { token: H.token });
  check('reject', rej.body.status === 'rejected' && rej.body.coinsCharged === 0, rej.body);
  check('caller got call.rejected', !!(await sA.waitFor('call.rejected', (p) => p.id === c2.body.id)));
  const c3 = await api('POST', '/calls', { token: A.token, body: { calleeId: H.id, type: 'voice' } });
  const can = await api('POST', `/calls/${c3.body.id}/cancel`, { token: A.token });
  check('cancel', can.body.status === 'cancelled' && can.body.endReason === 'cancelled', can.body);
  check('cancel again -> 409', (await api('POST', `/calls/${c3.body.id}/cancel`, { token: A.token })).status === 409);
  const cutH = await api('POST', '/calls', { token: A.token, body: { calleeId: H.id, type: 'voice' } });
  const hAct = await api('GET', '/me/activity', { token: H.token });
  check('activity: host sees the ringing call', hAct.body.call?.id === cutH.body.id && hAct.body.call.status === 'ringing' && hAct.body.room === null && hAct.body.roomRole === null, hAct.body);
  const aAct = await api('GET', '/me/activity', { token: A.token });
  check('activity: caller sees it too', aAct.body.call?.id === cutH.body.id && aAct.body.call.peer.id === H.id, aAct.body);
  const hCut = await api('POST', `/calls/${cutH.body.id}/end`, { token: H.token });
  check('host cuts a ringing call with /end -> rejected', hCut.status === 200 && hCut.body.status === 'rejected' && hCut.body.coinsCharged === 0, hCut.body);
  check('caller got call.rejected', !!(await sA.waitFor('call.rejected', (p) => p.id === cutH.body.id)));
  const cutA = await api('POST', '/calls', { token: A.token, body: { calleeId: H.id, type: 'video' } });
  const aCut = await api('POST', `/calls/${cutA.body.id}/end`, { token: A.token });
  check('caller cuts a ringing call with /end -> cancelled', aCut.status === 200 && aCut.body.status === 'cancelled' && aCut.body.endReason === 'cancelled', aCut.body);
  check('host got call.ended', !!(await sH.waitFor('call.ended', (p) => p.id === cutA.body.id && p.status === 'cancelled')));
  const endAgain = await api('POST', `/calls/${cutA.body.id}/end`, { token: H.token });
  check('/end on a call that is over -> 200, unchanged', endAgain.status === 200 && endAgain.body.status === 'cancelled', endAgain.body);
  check('/end on the ended call from before -> 200, unchanged', (await api('POST', `/calls/${call.body.id}/end`, { token: H.token })).body.status === 'ended');
  check('/end by someone else -> 403', (await api('POST', `/calls/${cutA.body.id}/end`, { token: C.token })).status === 403);
  check('activity: nothing open after the cut', (await api('GET', '/me/activity', { token: H.token })).body.call === null);
  check('host online again after the cuts', (await api('GET', `/hosts/${H.id}`, { token: C.token })).body.availability === 'online');
  const c4 = await api('POST', '/calls', { token: A.token, body: { calleeId: H.id, type: 'voice' } });
  const missed = await waitUntil(async () => {
    const c = await api('GET', `/calls/${c4.body.id}`, { token: A.token });
    return c.body.status === 'missed' ? c.body : null;
  }, 40000);
  check('unanswered call -> missed', !!missed && missed.coinsCharged === 0, missed);

  section('Call: low balance auto-end');
  await buy(C);
  await api('PATCH', '/dev/config', { dev: true, body: { voiceCoinsPerMinute: 40 } });
  const sC = connect(C.token);
  await sC.ready;
  const c5 = await api('POST', '/calls', { token: C.token, body: { calleeId: H.id, type: 'voice' } });
  await api('POST', `/calls/${c5.body.id}/accept`, { token: H.token });
  check('call.low_balance sent', !!(await sC.waitFor('call.low_balance', (p) => p.callId === c5.body.id, 10000)));
  const autoEnd = await sC.waitFor('call.ended', (p) => p.id === c5.body.id, 15000);
  check('call ended with insufficient_coins', autoEnd?.endReason === 'insufficient_coins' && autoEnd.coinsCharged === 80, autoEnd);
  await api('PATCH', '/dev/config', { dev: true, body: { voiceCoinsPerMinute: cfg.body.voiceCoinsPerMinute } });
  check('no partial minute (balance 20 left)', (await api('GET', '/me', { token: C.token })).body.coinBalance === pkg.coins - 80);

  section('Chat');
  const conv = await api('POST', '/conversations', { token: A.token, body: { userId: H.id } });
  check('open conversation', conv.status === 200 && conv.body.peer?.id === H.id, conv.body);
  check('same conversation again', (await api('POST', '/conversations', { token: A.token, body: { userId: H.id } })).body.id === conv.body.id);
  check('chat with self rejected', code(await api('POST', '/conversations', { token: A.token, body: { userId: A.id } })) === 'VALIDATION');
  const msg = await api('POST', `/conversations/${conv.body.id}/messages`, { token: A.token, body: { type: 'text', text: 'Hey' } });
  check('send text', msg.body.type === 'text' && msg.body.text === 'Hey', msg.body);
  check('host got chat.message', !!(await sH.waitFor('chat.message', (p) => p.message.id === msg.body.id)));
  check('empty text rejected', code(await api('POST', `/conversations/${conv.body.id}/messages`, { token: A.token, body: { type: 'text', text: '  ' } })) === 'VALIDATION');
  const hConvs = await api('GET', '/conversations', { token: H.token });
  check('unread count 1', hConvs.body.items.find((c) => c.id === conv.body.id)?.unreadCount === 1, hConvs.body);
  const voice = await api('POST', `/conversations/${conv.body.id}/voice-notes`, { token: H.token, form: fileForm({}, { file: [adtsAudio(3), 'v.aac', 'audio/aac'] }) });
  check('voice note', voice.body.type === 'voice' && voice.body.durationSeconds === 3 && voice.body.voiceUrl, voice.body);
  const vUrl = new URL(voice.body.voiceUrl);
  check('voice url is a signed /v1/media link', vUrl.pathname.startsWith('/v1/media/voice/') && vUrl.searchParams.get('sig'), voice.body.voiceUrl);
  const vFile = await fetch(`${BASE}${vUrl.pathname}${vUrl.search}`);
  check('signed voice link plays', vFile.status === 200 && vFile.headers.get('content-type')?.startsWith('audio/aac'), vFile.status);
  const vRange = await fetch(`${BASE}${vUrl.pathname}${vUrl.search}`, { headers: { range: 'bytes=0-9' } });
  check('voice link supports Range', vRange.status === 206);
  const tampered = new URL(vUrl);
  tampered.searchParams.set('exp', String(Number(vUrl.searchParams.get('exp')) + 3600));
  check('tampered voice link -> 403', (await fetch(`${BASE}${tampered.pathname}${tampered.search}`)).status === 403);
  check('voice link without signature -> 403', (await fetch(`${BASE}${vUrl.pathname}`)).status === 403);
  check('voice not public under /uploads', (await fetch(`${BASE}/uploads${vUrl.pathname.replace('/v1/media', '')}`)).status === 404);
  check('voice > 60s rejected', code(await api('POST', `/conversations/${conv.body.id}/voice-notes`, { token: H.token, form: fileForm({}, { file: [adtsAudio(75), 'v.aac', 'audio/aac'] }) })) === 'VALIDATION');
  check('image as voice rejected', code(await api('POST', `/conversations/${conv.body.id}/voice-notes`, { token: H.token, form: fileForm({}, { file: [PNG, 'v.m4a', 'audio/mp4'] }) })) === 'VALIDATION');
  await api('POST', `/conversations/${conv.body.id}/read`, { token: H.token });
  const hConvs2 = await api('GET', '/conversations', { token: H.token });
  check('read clears unread', hConvs2.body.items.find((c) => c.id === conv.body.id)?.unreadCount === 0);
  const aConvs = await api('GET', '/conversations', { token: A.token });
  check('voice preview text', aConvs.body.items.find((c) => c.id === conv.body.id)?.lastMessage?.preview === 'Voice note', aConvs.body.items[0]);
  const msgs = await api('GET', `/conversations/${conv.body.id}/messages?limit=1`, { token: A.token });
  check('messages paginate', msgs.body.items.length === 1 && msgs.body.nextCursor, msgs.body);
  const msgs2 = await api('GET', `/conversations/${conv.body.id}/messages?limit=1&cursor=${msgs.body.nextCursor}`, { token: A.token });
  check('messages page 2', msgs2.body.items[0]?.id === msg.body.id, msgs2.body);
  check('outsider cannot read', code(await api('GET', `/conversations/${conv.body.id}/messages`, { token: C.token })) === 'FORBIDDEN');

  section('Block');
  await api('POST', `/users/${H.id}/block`, { token: A.token });
  check('blocked: send -> USER_BLOCKED', code(await api('POST', `/conversations/${conv.body.id}/messages`, { token: H.token, body: { type: 'text', text: 'hi' } })) === 'USER_BLOCKED');
  check('blocked: call -> USER_BLOCKED', code(await api('POST', '/calls', { token: A.token, body: { calleeId: H.id, type: 'voice' } })) === 'USER_BLOCKED');
  check('blocked: thread hidden', !(await api('GET', '/conversations', { token: H.token })).body.items.some((c) => c.id === conv.body.id));
  check('blocked: host not listed', !(await api('GET', '/hosts?limit=50', { token: A.token })).body.items.some((h) => h.id === H.id));
  check('blocked: host detail -> 404', (await api('GET', `/hosts/${H.id}`, { token: A.token })).status === 404);
  check('block self rejected', code(await api('POST', `/users/${A.id}/block`, { token: A.token })) === 'VALIDATION');
  check('blocked: favorite hidden from favorites', !(await api('GET', '/hosts/favorites', { token: A.token })).body.items.some((h) => h.id === H.id));
  check('blocked: cannot add favorite', code(await api('POST', `/hosts/${H.id}/favorite`, { token: A.token })) === 'NOT_FOUND');
  const fromA = sA.events.length;
  const fromC = sC.events.length;
  await api('PATCH', '/host/availability', { token: H.token, body: { availability: 'offline' } });
  check('blocked: others still get host.availability', !!(await sC.waitFor('host.availability', (p) => p.hostId === H.id && p.availability === 'offline')));
  check('blocked: the blocker does not', eventsSince(sA, fromA, 'host.availability', (p) => p.hostId === H.id).length === 0 && eventsSince(sC, fromC, 'host.availability').length > 0);
  await api('PATCH', '/host/availability', { token: H.token, body: { availability: 'online' } });
  await api('DELETE', `/users/${H.id}/block`, { token: A.token });
  check('unblock restores thread', (await api('GET', '/conversations', { token: H.token })).body.items.some((c) => c.id === conv.body.id));
  check('unblock brings the favorite back', (await api('GET', '/hosts/favorites', { token: A.token })).body.items.some((h) => h.id === H.id));

  section('Rooms and gifts');
  check('non-host cannot create room', code(await api('POST', '/rooms', { token: A.token, body: { name: 'x' } })) === 'HOST_NOT_APPROVED');
  const room = await api('POST', '/rooms', { token: H.token, body: { name: 'Night talk' } });
  check('create room', room.body.status === 'live' && room.body.isPaid === false && room.body.entryFee === 0 && room.body.listenerCount === 0, room.body);
  check('room has createdAt, endedAt null', !Number.isNaN(Date.parse(room.body.createdAt)) && room.body.endedAt === null, room.body);
  check('no listener limit by default', room.body.listenerLimit === null && room.body.vipSeats === 0, room.body);
  check('second live room -> 409', code(await api('POST', '/rooms', { token: H.token, body: { name: 'Two' } })) === 'ALREADY_IN_CALL');
  check('host busy during room', (await api('GET', `/hosts/${H.id}`, { token: A.token })).body.availability === 'busy');
  const listedRoom = (await api('GET', '/rooms', { token: A.token })).body.items.find((r) => r.id === room.body.id);
  check('room listed, free', listedRoom?.entryFee === 0 && listedRoom.isPaid === false && listedRoom.host?.id === H.id, listedRoom);
  await api('POST', `/users/${H.id}/block`, { token: C.token });
  check('blocked: room hidden from the list', !(await api('GET', '/rooms?limit=50', { token: C.token })).body.items.some((r) => r.id === room.body.id));
  check('blocked: room detail -> 404', code(await api('GET', `/rooms/${room.body.id}`, { token: C.token })) === 'NOT_FOUND');
  check('blocked: join -> USER_BLOCKED', code(await api('POST', `/rooms/${room.body.id}/join`, { token: C.token })) === 'USER_BLOCKED');
  await api('DELETE', `/users/${H.id}/block`, { token: C.token });
  check('unblocked: room visible again', (await api('GET', `/rooms/${room.body.id}`, { token: C.token })).status === 200);
  const aCoins = (await api('GET', '/me', { token: A.token })).body.coinBalance;
  const join = await api('POST', `/rooms/${room.body.id}/join`, { token: A.token });
  check('join free room', join.body.listenerCount === 1 && join.body.listeners[0]?.id === A.id, join.body);
  check('free join: coinsCharged 0, balance unchanged', join.body.coinsCharged === 0 && join.body.coinBalance === aCoins, join.body);
  const aRtc = await api('POST', `/rooms/${room.body.id}/rtc`, { token: A.token });
  check('room rtc listener = audience', aRtc.body.role === 'audience' && rtcOk(aRtc.body, room.body.id, A.id), shortRtc(aRtc.body));
  check('host got room.listener_joined', !!(await sH.waitFor('room.listener_joined', (p) => p.roomId === room.body.id)));
  const balBefore = (await api('GET', '/me', { token: A.token })).body.coinBalance;
  const join2 = await api('POST', `/rooms/${room.body.id}/join`, { token: A.token });
  check('join again while inside: coinsCharged 0', join2.status === 200 && join2.body.coinsCharged === 0 && join2.body.coinBalance === balBefore, join2.body);
  const hRoomAct = await api('GET', '/me/activity', { token: H.token });
  check('activity: host sees their room', hRoomAct.body.room?.id === room.body.id && hRoomAct.body.roomRole === 'host' && hRoomAct.body.call === null, hRoomAct.body);
  const aRoomAct = await api('GET', '/me/activity', { token: A.token });
  check('activity: listener sees the room', aRoomAct.body.room?.id === room.body.id && aRoomAct.body.roomRole === 'listener', aRoomAct.body);
  check('join twice does not charge or duplicate', (await api('GET', `/rooms/${room.body.id}`, { token: A.token })).body.listenerCount === 1 && (await api('GET', '/me', { token: A.token })).body.coinBalance === balBefore);

  // Seats: limit 2, the last 1 only for VIP members. A (not VIP yet) is inside.
  await api('PATCH', '/dev/config', { dev: true, body: { roomListenerLimit: 2, roomVipSeats: 1 } });
  check('seat change: listener got room.updated', !!(await sA.waitFor('room.updated', (p) => p.roomId === room.body.id && p.listenerLimit === 2 && p.vipSeats === 1 && p.entryFee === 0)));
  const limited = await api('GET', `/rooms/${room.body.id}`, { token: C.token });
  check('room shows the limit and VIP seats', limited.body.listenerLimit === 2 && limited.body.vipSeats === 1, limited.body);
  const fullJoin = await api('POST', `/rooms/${room.body.id}/join`, { token: C.token });
  check('non-VIP -> VIP_SEATS_ONLY when only VIP seats are left', fullJoin.status === 409 && code(fullJoin) === 'VIP_SEATS_ONLY' && /VIP/.test(fullJoin.body.error.message), fullJoin.body);
  const V = await vipUser('Vee');
  const vJoin = await api('POST', `/rooms/${room.body.id}/join`, { token: V.token });
  check('VIP takes the VIP seat', vJoin.status === 200 && vJoin.body.listenerCount === 2, vJoin.body);
  check('VIP listed first', vJoin.body.listeners[0]?.id === V.id && vJoin.body.listeners[1]?.id === A.id, vJoin.body.listeners);
  const V2 = await vipUser('Vee two');
  const fullVip = await api('POST', `/rooms/${room.body.id}/join`, { token: V2.token });
  check('every seat taken -> ROOM_FULL for VIP too', code(fullVip) === 'ROOM_FULL' && fullVip.body.error.message === 'This room is full', fullVip.body);
  const fullNonVip = await api('POST', `/rooms/${room.body.id}/join`, { token: C.token });
  check('every seat taken -> ROOM_FULL (not VIP_SEATS_ONLY) for non-VIP', code(fullNonVip) === 'ROOM_FULL' && fullNonVip.body.error.message === 'This room is full', fullNonVip.body);
  check('already inside: join again is fine when full', (await api('POST', `/rooms/${room.body.id}/join`, { token: A.token })).status === 200);
  await api('POST', `/rooms/${room.body.id}/leave`, { token: V.token });
  await api('PATCH', '/dev/config', { dev: true, body: { roomListenerLimit: null, roomVipSeats: 0 } });
  check('cannot make room paid before fee is set', (await api('POST', `/dev/rooms/${room.body.id}/paid`, { dev: true, body: { isPaid: true } })).status === 409);
  await api('PATCH', '/dev/config', { dev: true, body: { roomEntryFeeCoins: 20 } });
  const paid = await api('POST', `/dev/rooms/${room.body.id}/paid`, { dev: true, body: { isPaid: true } });
  check('room is now paid', paid.body.isPaid === true && paid.body.entryFee === 20, paid.body);
  check('paid: listener got room.updated', !!(await sA.waitFor('room.updated', (p) => p.roomId === room.body.id && p.isPaid === true && p.entryFee === 20)));
  check('paid: list shows the fee', (await api('GET', '/rooms', { token: C.token })).body.items.find((r) => r.id === room.body.id)?.entryFee === 20);
  const hEarn0 = (await api('GET', '/host/earnings', { token: H.token })).body.earningsBalance;
  const cJoin = await api('POST', `/rooms/${room.body.id}/join`, { token: C.token });
  check('paid join charges fee', cJoin.status === 200 && (await api('GET', '/me', { token: C.token })).body.coinBalance === pkg.coins - 80 - 20, cJoin.body);
  check('paid join: coinsCharged 20 and new balance', cJoin.body.coinsCharged === 20 && cJoin.body.coinBalance === pkg.coins - 80 - 20, cJoin.body);
  const entryShare = Math.round((20 * cfg.body.hostSharePercent) / 100);
  const hEarn1 = await api('GET', '/host/earnings', { token: H.token });
  check('host earned the entry share (room_entry_earn)', hEarn1.body.earningsBalance === hEarn0 + entryShare && hEarn1.body.items[0]?.type === 'room_entry_earn', hEarn1.body.items?.[0]);
  const cAgain = await api('POST', `/rooms/${room.body.id}/join`, { token: C.token });
  check('paid: join again while inside charges nothing', cAgain.body.coinsCharged === 0 && cAgain.body.coinBalance === pkg.coins - 100, cAgain.body);
  await api('POST', `/rooms/${room.body.id}/leave`, { token: C.token });
  const cRejoin = await api('POST', `/rooms/${room.body.id}/join`, { token: C.token });
  check('rejoin charges again -> 402 with 0 coins', code(cRejoin) === 'INSUFFICIENT_COINS', cRejoin.body);
  check('failed join leaves user out', !(await api('GET', `/rooms/${room.body.id}`, { token: C.token })).body.listeners.some((l) => l.id === C.id));
  const gifts = await api('GET', '/gifts', { token: A.token });
  check('gift list (active only)', gifts.body.items?.length > 0 && gifts.body.items.every((x) => x.isActive === true), gifts.body);
  const g = gifts.body.items[0];
  const hEarn2 = (await api('GET', '/host/earnings', { token: H.token })).body.earningsBalance;
  const sent = await api('POST', `/rooms/${room.body.id}/gifts`, { token: A.token, body: { giftId: g.id } });
  const giftShare = Math.round((g.priceCoins * cfg.body.hostSharePercent) / 100);
  check('send gift', sent.body.coinsCharged === g.priceCoins && sent.body.coinBalance === balBefore - g.priceCoins, sent.body);
  check('gift: hostEarningsCredited = share', sent.body.hostEarningsCredited === giftShare, sent.body);
  const hEarn3 = await api('GET', '/host/earnings', { token: H.token });
  check('host earned the gift share (gift_earn)', hEarn3.body.earningsBalance === hEarn2 + giftShare && hEarn3.body.items[0]?.type === 'gift_earn', hEarn3.body.items?.[0]);
  const giftEv = await sH.waitFor('room.gift', (p) => p.roomId === room.body.id);
  check('room got room.gift', giftEv?.sender?.id === A.id && giftEv.hostId === H.id && giftEv.gift?.id === g.id, giftEv);
  check('non-listener gift -> 403', code(await api('POST', `/rooms/${room.body.id}/gifts`, { token: C.token, body: { giftId: g.id } })) === 'FORBIDDEN');
  // The host may gift a host on a seat, but not themselves (the default recipient is the room host).
  check('host cannot gift themselves -> 400', code(await api('POST', `/rooms/${room.body.id}/gifts`, { token: H.token, body: { giftId: g.id } })) === 'VALIDATION');
  check('unknown gift -> 400', code(await api('POST', `/rooms/${room.body.id}/gifts`, { token: A.token, body: { giftId: 'gft_999999' } })) === 'VALIDATION');
  const hostRtc = await api('POST', `/rooms/${room.body.id}/rtc`, { token: H.token });
  check('room rtc host = host', hostRtc.body.role === 'host' && rtcOk(hostRtc.body, room.body.id, H.id), shortRtc(hostRtc.body));
  check('outsider rtc -> 403', code(await api('POST', `/rooms/${room.body.id}/rtc`, { token: C.token })) === 'FORBIDDEN');
  check('only host removes', code(await api('POST', `/rooms/${room.body.id}/listeners/${A.id}/remove`, { token: C.token })) === 'FORBIDDEN');
  check('listener cannot end -> 403', code(await api('POST', `/rooms/${room.body.id}/end`, { token: A.token })) === 'FORBIDDEN');
  const rm = await api('POST', `/rooms/${room.body.id}/listeners/${A.id}/remove`, { token: H.token });
  check('host removes listener', rm.body.ok === true && rm.body.listenerCount === 0, rm.body);
  check('removed user got event', !!(await sA.waitFor('room.listener_left', (p) => p.userId === A.id && p.removed)));
  check('removed user cannot rejoin', code(await api('POST', `/rooms/${room.body.id}/join`, { token: A.token })) === 'FORBIDDEN');
  // Free again: C (0 coins) can join, so a listener is inside when the host ends.
  const evMark = sH.events.length;
  await api('POST', `/dev/rooms/${room.body.id}/paid`, { dev: true, body: { isPaid: false } });
  const freeEv = async () => sH.events.slice(evMark).some((e) => e.event === 'room.updated' && e.payload.roomId === room.body.id && e.payload.isPaid === false && e.payload.entryFee === 0);
  check('free again: room.updated', !!(await waitUntil(freeEv, 3000)));
  const cFree = await api('POST', `/rooms/${room.body.id}/join`, { token: C.token });
  check('free join with 0 coins', cFree.status === 200 && cFree.body.coinsCharged === 0, cFree.body);
  const ended = await api('POST', `/rooms/${room.body.id}/end`, { token: H.token });
  check('end room', ended.body.status === 'ended' && !Number.isNaN(Date.parse(ended.body.endedAt)), ended.body);
  check('listener got room.ended (host_ended)', !!(await sC.waitFor('room.ended', (p) => p.roomId === room.body.id && p.reason === 'host_ended')));
  check('host got room.ended too', !!(await sH.waitFor('room.ended', (p) => p.roomId === room.body.id && p.reason === 'host_ended')));
  check('end again just returns it', (await api('POST', `/rooms/${room.body.id}/end`, { token: H.token })).body.status === 'ended');
  check('ended room gone from the list', !(await api('GET', '/rooms?limit=50', { token: C.token })).body.items.some((r) => r.id === room.body.id));
  check('ended room detail -> 404', code(await api('GET', `/rooms/${room.body.id}`, { token: C.token })) === 'NOT_FOUND');
  check('ended room rtc -> ROOM_ENDED', code(await api('POST', `/rooms/${room.body.id}/rtc`, { token: H.token })) === 'ROOM_ENDED');
  check('join ended room -> ROOM_ENDED', code(await api('POST', `/rooms/${room.body.id}/join`, { token: C.token })) === 'ROOM_ENDED');
  check('host online after room', (await api('GET', `/hosts/${H.id}`, { token: A.token })).body.availability === 'online');
  await api('PATCH', '/dev/config', { dev: true, body: { roomEntryFeeCoins: null } });

  section('Empty rooms end by themselves');
  const inMin = (m) => new Date(Date.now() + m * 60_000).toISOString();
  const closeEmpty = (m) => api('POST', '/dev/jobs/close-empty-rooms', { dev: true, body: { asOf: inMin(m) } });
  // An ended room's detail is 404.
  const roomStatus = async (r) => {
    const d = await api('GET', `/rooms/${r.body.id}`, { token: H.token });
    return code(d) === 'NOT_FOUND' ? 'ended' : d.body.status;
  };
  const er = await api('POST', '/rooms', { token: H.token, body: { name: 'Quiet room' } });
  await api('POST', `/rooms/${er.body.id}/join`, { token: A.token });
  await closeEmpty(40);
  check('room with a listener inside stays live', (await roomStatus(er)) === 'live');
  await api('POST', `/rooms/${er.body.id}/leave`, { token: A.token });
  await closeEmpty(20);
  check('stays live 20 min after the last listener left', (await roomStatus(er)) === 'live');
  const erClosed = await closeEmpty(31);
  check('ends 30 min after the last listener left', erClosed.body.closed >= 1 && (await roomStatus(er)) === 'ended', erClosed.body);
  check('host got room.ended with reason empty', !!(await sH.waitFor('room.ended', (p) => p.roomId === er.body.id && p.reason === 'empty')));
  check('host not busy any more', (await api('GET', `/hosts/${H.id}`, { token: A.token })).body.availability === 'online');
  check('activity: room gone', (await api('GET', '/me/activity', { token: H.token })).body.room === null);
  const er2 = await api('POST', '/rooms', { token: H.token, body: { name: 'Nobody came' } });
  await closeEmpty(29);
  check('room nobody joined: live before 30 min', (await roomStatus(er2)) === 'live');
  await closeEmpty(31);
  check('room nobody joined: ends after 30 min', (await roomStatus(er2)) === 'ended');
  check('the job again changes nothing', (await closeEmpty(31)).body.closed === 0);
  check('empty rooms: bad asOf -> 400', code(await api('POST', '/dev/jobs/close-empty-rooms', { dev: true, body: { asOf: 'soon' } })) === 'VALIDATION');

  section('Random match');
  const m1 = await api('POST', '/match/start', { token: A.token });
  check('match offered', m1.body.status === 'offered' && m1.body.offerId, m1.body);
  if (m1.body.status === 'offered') {
    const again = await api('POST', '/match/start', { token: A.token });
    check('start again returns same offer', again.body.offerId === m1.body.offerId, again.body);
    const sk = await api('POST', '/match/skip', { token: A.token, body: { offerId: m1.body.offerId } });
    check('skip -> next or searching', ['offered', 'searching'].includes(sk.body.status), sk.body);
    if (sk.body.status === 'offered') check('skipped host not offered again', sk.body.host.id !== m1.body.host.id);
    check('cancel search', (await api('POST', '/match/cancel', { token: A.token })).body.status === 'left');
    const m2 = await api('POST', '/match/start', { token: A.token });
    check('decline', (await api('POST', '/match/decline', { token: A.token, body: { offerId: m2.body.offerId } })).body.status === 'left');
    const m3 = await api('POST', '/match/start', { token: A.token });
    const before = (await api('GET', '/me', { token: A.token })).body.coinBalance;
    const ma = await api('POST', '/match/accept', { token: A.token, body: { offerId: m3.body.offerId } });
    check('accept -> active video call + rtc', ma.body.status === 'active' && ma.body.type === 'video' && ma.body.rtc?.channel === ma.body.id, ma.body);
    check('minute 1 charged', (await api('GET', '/me', { token: A.token })).body.coinBalance === before - cfg.body.videoCoinsPerMinute);
    if (m3.body.host?.id === H.id) check('host got match.accepted', !!(await sH.waitFor('match.accepted', (p) => p.call.id === ma.body.id)));
    check('accept twice -> OFFER_EXPIRED', code(await api('POST', '/match/accept', { token: A.token, body: { offerId: m3.body.offerId } })) === 'OFFER_EXPIRED');
    await api('POST', `/calls/${ma.body.id}/end`, { token: A.token });
  }

  section('VIP');
  const vip0 = await api('GET', '/vip', { token: A.token });
  check('vip inactive', vip0.body.active === false && vip0.body.priceInr === cfg.body.vipPriceInr, vip0.body);
  const vo = await api('POST', '/vip/orders', { token: A.token });
  check('vip order', vo.body.purpose === 'vip' && vo.body.coins === null && vo.body.amountInr === cfg.body.vipPriceInr, vo.body);
  await api('POST', `/dev/payments/orders/${vo.body.id}/mark-paid`, { dev: true });
  const vip1 = await api('GET', '/vip', { token: A.token });
  check('vip active after payment', vip1.body.active === true && vip1.body.expiresAt, vip1.body);
  const vo2 = await api('POST', '/vip/orders', { token: A.token });
  await api('POST', `/dev/payments/orders/${vo2.body.id}/mark-paid`, { dev: true });
  const vip2 = await api('GET', '/vip', { token: A.token });
  const days = (new Date(vip2.body.expiresAt) - new Date(vip1.body.expiresAt)) / 86_400_000;
  check('renewal adds days on top', Math.round(days) === cfg.body.vipValidityDays, { days });
  const wv = await api('GET', '/wallet', { token: A.token });
  const vipRow = wv.body.items.find((i) => i.orderId === vo.body.id);
  check('vip ledger row: 0 coins, rupees paid, its order', vipRow?.type === 'vip' && vipRow.coins === 0 && vipRow.amountInr === cfg.body.vipPriceInr, vipRow);
  check('vip order: days, no package', vo.body.vipDays === cfg.body.vipValidityDays && vo.body.packageId === null, vo.body);
  check('isVip on /me', (await api('GET', '/me', { token: A.token })).body.isVip === true);

  section('Earnings and payouts');
  const earn = await api('GET', '/host/earnings', { token: H.token });
  check('earnings', earn.body.earningsBalance > 0 && earn.body.today === earn.body.thisMonth && earn.body.items.length > 0, earn.body);
  check('earn types', earn.body.items.every((i) => ['call_earn', 'room_entry_earn', 'gift_earn'].includes(i.type)), earn.body.items);
  check('non-host earnings -> 403', code(await api('GET', '/host/earnings', { token: A.token })) === 'HOST_NOT_APPROVED');
  check('payout over balance -> 402', code(await api('POST', '/host/payouts', { token: H.token, body: { coins: earn.body.earningsBalance + 1, method: 'upi', details: { vpa: 'maya@upi' } } })) === 'INSUFFICIENT_COINS');
  check('bad IFSC -> 400', code(await api('POST', '/host/payouts', { token: H.token, body: { coins: 1, method: 'bank', details: { accountName: 'Maya', accountNumber: '123456789', ifsc: 'BAD' } } })) === 'VALIDATION');
  const po = await api('POST', '/host/payouts', { token: H.token, body: { coins: 1, method: 'upi', details: { vpa: 'maya@upi' } } });
  check('payout request', po.body.status === 'pending' && po.body.coins === 1, po.body);
  check('earnings debited', (await api('GET', '/host/earnings', { token: H.token })).body.earningsBalance === earn.body.earningsBalance - 1);
  await api('POST', `/dev/payouts/${po.body.id}/reject`, { dev: true, body: { reason: 'Test' } });
  check('reject credits back', (await api('GET', '/host/earnings', { token: H.token })).body.earningsBalance === earn.body.earningsBalance);
  check('payout list', (await api('GET', '/host/payouts', { token: H.token })).body.items[0]?.status === 'rejected');

  section('Reports');
  const rep = await api('POST', '/reports', { token: A.token, body: { targetType: 'user', targetId: H.id, contextType: 'chat', contextId: conv.body.id, reason: 'Spam or scam', details: '' } });
  check('report', rep.body.status === 'open' && rep.body.id?.startsWith('rpt_'), rep.body);
  check('bad reason -> 400', code(await api('POST', '/reports', { token: A.token, body: { targetType: 'user', targetId: H.id, contextType: 'chat', contextId: conv.body.id, reason: 'meh' } })) === 'VALIDATION');

  section('App problem report (Settings)');
  const appRep = (body) => api('POST', '/reports', { token: A.token, body: { targetType: 'app', targetId: 'support', contextType: 'settings', contextId: 'support', reason: 'Other', ...body } });
  const ar = await appRep({ details: 'The wallet screen does not load' });
  check('app problem report', ar.status === 200 && ar.body.status === 'open' && ar.body.id?.startsWith('rpt_'), ar.body);
  check('app report without details -> 400', code(await appRep({ details: '  ' })) === 'VALIDATION');
  check('app report with another targetId -> 400', code(await appRep({ targetId: H.id, details: 'Something broke' })) === 'VALIDATION');
  check('app report with another context -> 400', code(await appRep({ contextType: 'chat', contextId: conv.body.id, details: 'Something broke' })) === 'VALIDATION');
  check('settings context is only for app reports -> 400', code(await api('POST', '/reports', { token: A.token, body: { targetType: 'user', targetId: H.id, contextType: 'settings', contextId: 'support', reason: 'Other' } })) === 'VALIDATION');

  section('Notifications');
  const notes = async (u, q = '') => (await api('GET', `/notifications${q}`, { token: u.token })).body;
  const hN = await notes(H, '?limit=50');
  const hTypes = new Set(hN.items.map((n) => n.type));
  check('host list: approval, missed calls, payout', ['host.approved', 'call.missed', 'payout.rejected'].every((t) => hTypes.has(t)), [...hTypes]);
  check('newest first, ntf_ ids, unreadCount', hN.items.every((n, i) => n.id.startsWith('ntf_') && (i === 0 || Number(n.id.slice(4)) < Number(hN.items[i - 1].id.slice(4)))) && hN.unreadCount === hN.items.filter((n) => !n.readAt).length, hN);
  const missedFor = (id) => hN.items.filter((n) => n.type === 'call.missed' && n.data.callId === id);
  const m4 = missedFor(c4.body.id)[0];
  check('call that rang out -> call.missed with caller and type', !!m4 && m4.data.userId === A.id && m4.data.callType === 'voice' && /tried to call you/.test(m4.body) && m4.title === 'Missed voice call', m4);
  check('caller cancelled / hung up while ringing -> call.missed', missedFor(c3.body.id).length === 1 && missedFor(cutA.body.id).length === 1 && missedFor(cutA.body.id)[0].title === 'Missed video call');
  check('rejected calls are not missed calls', missedFor(c2.body.id).length === 0 && missedFor(cutH.body.id).length === 0);
  const payN = hN.items.find((n) => n.type === 'payout.rejected');
  check('payout notification carries payoutId', payN?.data.payoutId === po.body.id && !!Date.parse(payN.createdAt), payN);
  const aN = await notes(A, '?limit=50');
  check('user list: coins and VIP, no chat messages', aN.items.some((n) => n.type === 'wallet.credit' && n.data.coins) && aN.items.some((n) => n.type === 'vip' && n.data.vipExpiresAt) && !aN.items.some((n) => n.type.startsWith('chat') || n.type === 'call.incoming'), aN.items.map((n) => n.type));
  const p1 = await notes(H, '?limit=1');
  const p2 = await notes(H, `?limit=1&cursor=${p1.nextCursor}`);
  check('paging', p1.items.length === 1 && !!p1.nextCursor && p2.items.length === 1 && p2.items[0].id !== p1.items[0].id && p2.items[0].id === hN.items[1].id);
  check('limit over 50 -> 400', code(await api('GET', '/notifications?limit=51', { token: H.token })) === 'VALIDATION');
  check('bad cursor -> 400', code(await api('GET', '/notifications?cursor=nope', { token: H.token })) === 'VALIDATION');
  check('needs login', (await api('GET', '/notifications')).status === 401);
  const firstId = hN.items[0].id;
  const rd = await api('POST', `/notifications/${firstId}/read`, { token: H.token });
  check('mark one read', rd.body.ok === true && rd.body.unreadCount === hN.unreadCount - 1, rd.body);
  check('readAt set', !!Date.parse((await notes(H, '?limit=1')).items[0].readAt));
  check('mark it read again: no change', (await api('POST', `/notifications/${firstId}/read`, { token: H.token })).body.unreadCount === hN.unreadCount - 1);
  check("someone else's notification -> 404", code(await api('POST', `/notifications/${firstId}/read`, { token: A.token })) === 'NOT_FOUND');
  check('bad id -> 404', code(await api('POST', '/notifications/nope/read', { token: H.token })) === 'NOT_FOUND');
  const all = await api('POST', '/notifications/read-all', { token: H.token });
  check('read all', all.body.ok === true && all.body.unreadCount === 0 && (await notes(H, '?limit=50')).items.every((n) => n.readAt), all.body);
  const tN = await api('POST', '/dev/push/test', { dev: true, body: { userId: A.id, title: 'Hello', body: 'From QA' } });
  const live0 = await sA.waitFor('notification.new', (p) => p.notification?.id === tN.body.notificationId);
  check('notification.new on the socket', live0?.notification.type === 'test' && live0.notification.title === 'Hello' && live0.unreadCount === (await notes(A)).unreadCount, live0);

  section('Settings');
  const st = (u, body) => api('PATCH', '/me/settings', { token: u.token, body });
  check('defaults', JSON.stringify((await api('GET', '/me/settings', { token: A.token })).body) === JSON.stringify({ pushEnabled: true, messagePreview: true }));
  const s1 = await st(A, { messagePreview: false });
  check('turn previews off', s1.body.pushEnabled === true && s1.body.messagePreview === false, s1.body);
  check('saved', (await api('GET', '/me/settings', { token: A.token })).body.messagePreview === false);
  check('empty patch -> 400', code(await st(A, {})) === 'VALIDATION');
  const unk = await st(A, { showOnlineStatus: false });
  check('unknown setting -> 400 naming it', code(unk) === 'VALIDATION' && /showOnlineStatus/.test(unk.body.error.message), unk.body);
  check('not a boolean -> 400', code(await st(A, { pushEnabled: 'no' })) === 'VALIDATION');
  check('settings need login', (await api('GET', '/me/settings')).status === 401);
  await st(A, { pushEnabled: false });
  const off = await api('POST', '/dev/push/test', { dev: true, body: { userId: A.id } });
  check('push off: nothing pushed, still in the list', off.body.pushEnabled === false && off.body.sent === 0 && !!off.body.notificationId, off.body);
  const back = await st(A, { pushEnabled: true, messagePreview: true });
  check('both back on', back.body.pushEnabled === true && back.body.messagePreview === true && (await api('POST', '/dev/push/test', { dev: true, body: { userId: A.id } })).body.pushEnabled === true);

  section('Blocked list');
  const X = await readyUser('Xen');
  await api('POST', `/users/${C.id}/block`, { token: A.token });
  await sleep(5);
  await api('POST', `/users/${H.id}/block`, { token: A.token });
  await api('POST', `/users/${A.id}/block`, { token: X.token });
  const bl = await api('GET', '/users/blocked', { token: A.token });
  check('lists who you blocked, newest first', bl.status === 200 && bl.body.items.length === 2 && bl.body.items[0].id === H.id && bl.body.items[1].id === C.id && bl.body.nextCursor === null, bl.body);
  const b0 = bl.body.items[0];
  check('peer fields + blockedAt, no phone', typeof b0.displayName === 'string' && 'avatarUrl' in b0 && !!Date.parse(b0.blockedAt) && !('phone' in b0), b0);
  check('not who blocked you', !bl.body.items.some((u) => u.id === X.id));
  const bp1 = await api('GET', '/users/blocked?limit=1', { token: A.token });
  const bp2 = await api('GET', `/users/blocked?limit=1&cursor=${bp1.body.nextCursor}`, { token: A.token });
  check('blocked list paging', bp1.body.items[0]?.id === H.id && !!bp1.body.nextCursor && bp2.body.items[0]?.id === C.id && bp2.body.nextCursor === null, [bp1.body, bp2.body]);
  check('blocked list: bad cursor -> 400', code(await api('GET', '/users/blocked?cursor=nope', { token: A.token })) === 'VALIDATION');
  await api('DELETE', `/users/${H.id}/block`, { token: A.token });
  check('unblock removes them from the list', JSON.stringify((await api('GET', '/users/blocked', { token: A.token })).body.items.map((u) => u.id)) === JSON.stringify([C.id]));
  await api('DELETE', `/users/${C.id}/block`, { token: A.token });
  await api('DELETE', `/users/${A.id}/block`, { token: X.token });
  check('empty list', (await api('GET', '/users/blocked', { token: A.token })).body.items.length === 0);

  section('Help & Support');
  const T1 = await readyUser('Tia');
  const tk = (u, body) => api('POST', '/support/tickets', { token: u.token, body });
  check('ticket: no subject -> 400', code(await tk(T1, { category: 'payment', message: 'Coins did not come' })) === 'VALIDATION');
  check('ticket: bad category -> 400', code(await tk(T1, { subject: 'Coins', category: 'money', message: 'Coins did not come' })) === 'VALIDATION');
  check('ticket: message too short -> 400', code(await tk(T1, { subject: 'Coins', category: 'payment', message: 'hi' })) === 'VALIDATION');
  const t1 = await tk(T1, { subject: 'Coins not added', category: 'payment', message: 'I paid 99 but got no coins' });
  check('open a ticket', t1.status === 200 && /^tkt_\d+$/.test(t1.body.id) && t1.body.status === 'open' && t1.body.category === 'payment' && t1.body.lastMessage?.sender === 'user' && t1.body.unreadCount === 0, t1.body);
  const myT = await api('GET', '/support/tickets', { token: T1.token });
  check('my tickets', myT.body.items?.[0]?.id === t1.body.id && myT.body.nextCursor === null, myT.body);
  check('filter by status', (await api('GET', '/support/tickets?status=closed', { token: T1.token })).body.items.length === 0 && code(await api('GET', '/support/tickets?status=maybe', { token: T1.token })) === 'VALIDATION');
  const tm = await api('GET', `/support/tickets/${t1.body.id}/messages`, { token: T1.token });
  check('first message in the thread', tm.body.items?.length === 1 && tm.body.items[0].sender === 'user' && tm.body.items[0].text === 'I paid 99 but got no coins' && tm.body.items[0].senderName === null && /^tmsg_/.test(tm.body.items[0].id), tm.body);
  const tsend = await api('POST', `/support/tickets/${t1.body.id}/messages`, { token: T1.token, body: { text: 'Order ord_1' } });
  check('write more', tsend.status === 200 && tsend.body.sender === 'user' && tsend.body.text === 'Order ord_1', tsend.body);
  check('empty message -> 400', code(await api('POST', `/support/tickets/${t1.body.id}/messages`, { token: T1.token, body: { text: '  ' } })) === 'VALIDATION');
  check("someone else's ticket -> 404", (await api('GET', `/support/tickets/${t1.body.id}`, { token: A.token })).status === 404 && (await api('POST', `/support/tickets/${t1.body.id}/messages`, { token: A.token, body: { text: 'x' } })).status === 404);
  check('unknown ticket -> 404', (await api('GET', '/support/tickets/tkt_99999999', { token: T1.token })).status === 404);
  const tclose = await api('POST', `/support/tickets/${t1.body.id}/close`, { token: T1.token });
  check('user closes it', tclose.body.status === 'closed' && tclose.body.closedBy === 'user' && !!Date.parse(tclose.body.closedAt), tclose.body);
  check('close again -> 409', code(await api('POST', `/support/tickets/${t1.body.id}/close`, { token: T1.token })) === 'INVALID_STATE');
  await api('POST', `/support/tickets/${t1.body.id}/messages`, { token: T1.token, body: { text: 'Still not fixed' } });
  const reopened = await api('GET', `/support/tickets/${t1.body.id}`, { token: T1.token });
  check('writing in a closed ticket opens it again', reopened.body.status === 'open' && reopened.body.closedAt === null && reopened.body.lastMessage.text === 'Still not fixed', reopened.body);
  check('mark read', (await api('POST', `/support/tickets/${t1.body.id}/read`, { token: T1.token })).body.ok === true);
  await tk(T1, { subject: 'Second', category: 'calls', message: 'Call dropped twice' });
  await tk(T1, { subject: 'Third', category: 'other', message: 'Question about VIP' });
  const fourth = await tk(T1, { subject: 'Fourth', category: 'other', message: 'One more thing' });
  check(`at most 3 open tickets -> 409`, code(fourth) === 'INVALID_STATE' && /3 open tickets/.test(fourth.body.error.message), fourth.body);
  const tp1 = await api('GET', '/support/tickets?limit=2', { token: T1.token });
  const tp2 = await api('GET', `/support/tickets?limit=2&cursor=${tp1.body.nextCursor}`, { token: T1.token });
  check('tickets paging', tp1.body.items.length === 2 && !!tp1.body.nextCursor && tp2.body.items.length === 1 && tp2.body.items[0].id === t1.body.id);
  const TS = await readyUser('Sus');
  await api('POST', `/dev/users/${TS.id}/status`, { dev: true, body: { status: 'suspended' } });
  const susT = await tk(TS, { subject: 'Why suspended?', category: 'account', message: 'Please tell me why my account is suspended' });
  check('a suspended account can still write to support', susT.status === 200 && susT.body.status === 'open', susT.body);
  check('and read its tickets', (await api('GET', '/support/tickets', { token: TS.token })).status === 200);
  await api('POST', `/dev/users/${TS.id}/status`, { dev: true, body: { status: 'active' } });
  check('support needs login', (await api('GET', '/support/tickets')).status === 401);

  section('Delete account without the app');
  const dc = (b) => api('POST', '/account-deletion/code', { body: b });
  const dconf = (b) => api('POST', '/account-deletion/confirm', { body: b });
  const WRONG = OTP === '000000' ? '111111' : '000000';
  const noAcc = { countryIso: 'IN', dialCode: '91', phone: randPhone() };
  const nc = await dc(noAcc);
  check('code for a number without an account: the same answer', nc.status === 200 && nc.body.sent === true && nc.body.expiresInSeconds === 300, nc.body);
  check('...but there is nothing to confirm', code(await dconf({ ...noAcc, code: OTP, confirm: true })) === 'OTP_INVALID');
  check('bad number -> 400', code(await dc({ countryIso: 'IN', dialCode: '91', phone: '123' })) === 'VALIDATION');
  const DA = await readyUser('Dee');
  const daP = { countryIso: 'IN', dialCode: '91', phone: DA.phone };
  await api('POST', '/auth/otp/send', { body: daP });
  check('a login code cannot delete the account', code(await dconf({ ...daP, code: OTP, confirm: true })) === 'OTP_INVALID');
  const daLogin = await api('POST', '/auth/otp/verify', { body: { ...daP, code: OTP } });
  check('(the login code still logs in)', daLogin.status === 200);
  check('deletion code sent', (await dc(daP)).body.sent === true);
  check('a deletion code cannot log in', code(await api('POST', '/auth/otp/verify', { body: { ...daP, code: OTP } })) === 'OTP_INVALID');
  check('confirm is required', code(await dconf({ ...daP, code: OTP })) === 'VALIDATION' && code(await dconf({ ...daP, code: OTP, confirm: false })) === 'VALIDATION');
  check('wrong code -> OTP_INVALID', code(await dconf({ ...daP, code: WRONG, confirm: true })) === 'OTP_INVALID');
  const daDone = await dconf({ ...daP, code: OTP, confirm: true });
  check('account deleted with the code', daDone.status === 200 && daDone.body.ok === true && !!Date.parse(daDone.body.deletedAt), daDone.body);
  check('its logins stop working', (await api('GET', '/me', { token: DA.token })).status === 401 && (await api('GET', '/me', { token: daLogin.body.accessToken })).status === 401);
  check('the same code cannot be used again', code(await dconf({ ...daP, code: OTP, confirm: true })) === 'OTP_INVALID');
  const daBack = await login(DA.phone);
  check('the number signs up again as a new account', daBack.isNewUser === true && daBack.id !== DA.id);

  const DS = await readyUser('Sus Dee');
  const dsP = { countryIso: 'IN', dialCode: '91', phone: DS.phone };
  await api('POST', `/dev/users/${DS.id}/status`, { dev: true, body: { status: 'suspended' } });
  await dc(dsP);
  check('a suspended account can delete too', (await dconf({ ...dsP, code: OTP, confirm: true })).body.ok === true);
  check('...and no new code is sent for it', (await dc(dsP)).body.sent === true && code(await dconf({ ...dsP, code: OTP, confirm: true })) === 'OTP_INVALID');
  await api('POST', '/auth/otp/send', { body: dsP });
  check('its number stays blocked', code(await api('POST', '/auth/otp/verify', { body: { ...dsP, code: OTP, acceptTerms: true } })) === 'ACCOUNT_DELETED');

  // The web page (no app): number -> code -> confirm, plain HTML forms.
  const WB = await readyUser('Web Dee');
  const web = (p, fields) => fetch(`${BASE}/account/delete${p}`, fields ? { method: 'POST', body: new URLSearchParams(fields) } : undefined);
  const dw0 = await web('');
  const dw0h = await dw0.text();
  check(
    'web page: number form, strict CSP, no scripts',
    dw0.status === 200 && /form-action 'self'/.test(dw0.headers.get('content-security-policy')) && dw0.headers.get('cache-control') === 'no-store' && dw0h.includes('action="/account/delete/code"') && !dw0h.includes('<script'),
  );
  const dw1 = await web('/code', { dialCode: '+91', phone: WB.phone });
  const dw1h = await dw1.text();
  check('web: code step', dw1.status === 200 && dw1h.includes(`+91 ${WB.phone}`) && dw1h.includes('name="code"') && dw1h.includes('action="/account/delete/confirm"'));
  const dwNo = await web('/confirm', { dialCode: '91', phone: WB.phone, code: OTP });
  check('web: box not ticked -> asks again', dwNo.status === 400 && (await dwNo.text()).includes('Tick the box'));
  const dwBad = await web('/confirm', { dialCode: '91', phone: WB.phone, code: WRONG, confirm: 'yes' });
  check('web: wrong code shown on the page', dwBad.status === 401 && (await dwBad.text()).includes('Incorrect code'));
  const dwOk = await web('/confirm', { dialCode: '91', phone: WB.phone, code: OTP, confirm: 'yes' });
  check('web: account deleted', dwOk.status === 200 && (await dwOk.text()).includes('Your account is deleted'));
  check('web: its login stops working', (await api('GET', '/me', { token: WB.token })).status === 401);
  const dwCc = await web('/code', { dialCode: '999', phone: '9876543210' });
  check('web: unknown country code', dwCc.status === 400 && (await dwCc.text()).includes('valid country code'));
  const dwEsc = await web('/code', { dialCode: '91', phone: '<b>1</b>' });
  check('web: what was typed is escaped', !(await dwEsc.text()).includes('<b>1</b>'));
  const delPage = await (await fetch(`${BASE}/pages/delete-account`)).text();
  check('the Delete account page has the button', delPage.includes('href="/account/delete"') && delPage.includes('Delete my account'));

  section('Suspension');
  await api('POST', `/dev/users/${C.id}/status`, { dev: true, body: { status: 'suspended' } });
  const cm = await api('GET', '/me', { token: C.token });
  check('suspended: GET /me still works', cm.status === 200 && cm.body.status === 'suspended', cm.body);
  check('suspended: other routes 403', code(await api('GET', '/hosts', { token: C.token })) === 'ACCOUNT_SUSPENDED');
  await api('POST', `/dev/users/${C.id}/status`, { dev: true, body: { status: 'active' } });
  const live = await api('POST', '/calls', { token: A.token, body: { calleeId: H.id, type: 'voice' } });
  await api('POST', `/calls/${live.body.id}/accept`, { token: H.token });
  await api('POST', `/dev/users/${H.id}/status`, { dev: true, body: { status: 'suspended' } });
  const adminEnd = await sA.waitFor('call.ended', (p) => p.id === live.body.id);
  check('suspending the host ends the live call (admin)', adminEnd?.status === 'ended' && adminEnd.endReason === 'admin', adminEnd ?? live.body);
  check('suspended account socket dropped', !!(await waitUntil(async () => !sH.socket.connected, 3000)));
  await api('POST', `/dev/users/${H.id}/status`, { dev: true, body: { status: 'active' } });

  section('Account deletion');
  const D = await readyUser('Dee');
  const dAv = await api('POST', '/me/avatar', { token: D.token, form: fileForm({}, { file: [PNG, 'a.png', 'image/png'] }) });
  const dConv = await api('POST', '/conversations', { token: D.token, body: { userId: A.id } });
  await api('POST', `/conversations/${dConv.body.id}/messages`, { token: D.token, body: { type: 'text', text: 'bye soon' } });
  const sD = connect(D.token);
  await sD.ready;
  const del = await api('DELETE', '/me', { token: D.token });
  check('delete my account', del.status === 200 && del.body.ok === true, del.body);
  check('token dead after delete', (await api('GET', '/me', { token: D.token })).status === 401);
  check('refresh dead after delete', (await api('POST', '/auth/refresh', { body: { refreshToken: D.refresh } })).status === 401);
  check('socket dropped after delete', !!(await waitUntil(async () => !sD.socket.connected, 3000)));
  check('profile photo file removed', (await fetch(dAv.body.avatarUrl)).status === 404);
  const aList = await api('GET', '/conversations', { token: A.token });
  const dPeer = aList.body.items.find((c) => c.id === dConv.body.id)?.peer;
  check('the other side sees "Deleted user"', dPeer?.displayName === 'Deleted user' && dPeer.avatarUrl === '', dPeer);
  check('cannot open a chat with a deleted account', code(await api('POST', '/conversations', { token: A.token, body: { userId: D.id } })) === 'NOT_FOUND');
  const dAgain = await login(D.phone);
  check('same number signs up as a new account', dAgain.isNewUser === true && dAgain.id !== D.id, dAgain);

  // A host with a live room, a listener and a payout waiting.
  const H2 = await readyUser('Hana');
  await applyAs(H2, { age: 26, fullName: 'Hana Shah' });
  await api('POST', `/dev/hosts/${H2.id}/approve`, { dev: true });
  await api('PATCH', '/host/availability', { token: H2.token, body: { availability: 'online' } });
  await api('POST', `/hosts/${H2.id}/favorite`, { token: A.token });
  const h2Room = await api('POST', '/rooms', { token: H2.token, body: { name: 'Last night' } });
  await api('POST', `/rooms/${h2Room.body.id}/join`, { token: A.token });
  const pricey = (await api('GET', '/gifts', { token: A.token })).body.items.find((x) => x.priceCoins >= 3);
  await api('POST', `/rooms/${h2Room.body.id}/gifts`, { token: A.token, body: { giftId: pricey.id } });
  const h2Payout = await api('POST', '/host/payouts', { token: H2.token, body: { coins: 1, method: 'upi', details: { vpa: 'hana@upi' } } });
  check('host has a payout waiting', h2Payout.body.status === 'pending', h2Payout.body);
  check('delete with a payout waiting -> PAYOUT_PENDING', code(await api('DELETE', '/me', { token: H2.token })) === 'PAYOUT_PENDING');
  check('still a working account', (await api('GET', '/me', { token: H2.token })).status === 200);
  await api('POST', `/dev/payouts/${h2Payout.body.id}/reject`, { dev: true, body: { reason: 'Test' } });
  check('host deletes after the payout is settled', (await api('DELETE', '/me', { token: H2.token })).body?.ok === true);
  check('their live room ended for listeners', !!(await sA.waitFor('room.ended', (p) => p.roomId === h2Room.body.id && p.reason === 'host_ended')));
  check('host gone from the host list', !(await api('GET', '/hosts?limit=50', { token: A.token })).body.items.some((h) => h.id === H2.id));
  check('host detail -> 404', (await api('GET', `/hosts/${H2.id}`, { token: A.token })).status === 404);
  check('removed from favorites', !(await api('GET', '/hosts/favorites', { token: A.token })).body.items.some((h) => h.id === H2.id));
  check('host.availability offline sent', !!(await sA.waitFor('host.availability', (p) => p.hostId === H2.id && p.availability === 'offline')));

  // A suspended account can delete too, but its number stays taken.
  const S2 = await readyUser('Sus');
  await api('POST', `/dev/users/${S2.id}/status`, { dev: true, body: { status: 'suspended' } });
  check('suspended account can delete', (await api('DELETE', '/me', { token: S2.token })).body?.ok === true);
  const sPhone = { countryIso: 'IN', dialCode: '91', phone: S2.phone };
  await api('POST', '/auth/otp/send', { body: sPhone });
  check('its number cannot sign up again -> ACCOUNT_DELETED', code(await api('POST', '/auth/otp/verify', { body: { ...sPhone, code: OTP, acceptTerms: true } })) === 'ACCOUNT_DELETED');
  check('dev status cannot bring a deleted account back', code(await api('POST', `/dev/users/${S2.id}/status`, { dev: true, body: { status: 'active' } })) === 'NOT_FOUND');

  section('Refresh and logout');
  const r1 = await api('POST', '/auth/refresh', { body: { refreshToken: A.refresh } });
  check('refresh', r1.status === 200 && r1.body.accessToken && r1.body.refreshToken !== A.refresh, r1.body);
  check('old refresh token stops working', (await api('POST', '/auth/refresh', { body: { refreshToken: A.refresh } })).status === 401);
  check('logout', (await api('POST', '/auth/logout', { token: r1.body.accessToken })).body.ok === true);
  check('access token dead after logout', (await api('GET', '/me', { token: r1.body.accessToken })).status === 401);
  check('refresh dead after logout', (await api('POST', '/auth/refresh', { body: { refreshToken: r1.body.refreshToken } })).status === 401);

  for (const s of [sA, sH, sC]) s.socket.close();
}

try {
  await main();
} catch (err) {
  failures.push(`crashed: ${err.message}`);
  console.error(err);
} finally {
  // Put shared config back even if a step failed.
  if (originalConfig) {
    const { voiceCoinsPerMinute, roomEntryFeeCoins, roomListenerLimit = null, roomVipSeats = 0 } = originalConfig;
    await api('PATCH', '/dev/config', { dev: true, body: { voiceCoinsPerMinute, roomEntryFeeCoins, roomListenerLimit, roomVipSeats } }).catch(() => {});
  }
  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    for (const f of failures) console.log(`  - ${f}`);
    process.exitCode = 1;
  }
  process.exit();
}
