// End-to-end check of the WeJoy-style update against a running dev server: host photos and cover
// video (with admin review), call ratings, host feeds and popularity, room stage seats, room chat,
// gifts to a host on a seat, notice, frames, banners, uploads and the new settings.
//   npm start  (NODE_ENV=development, dev routes on; short timers help: BILLING_INTERVAL_SECONDS=3)
//   npm run smoke:wejoy
// Needs ffmpeg (ffmpeg-static from npm install, FFMPEG_PATH, or ffmpeg on PATH) for the video part.
// Creates throwaway accounts and admins in the dev database (admins are disabled at the end).
// Never run against production.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { io } from 'socket.io-client';

dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env'), quiet: true });

const { db } = await import('../src/db/knex.js');
const { hashPassword } = await import('../src/lib/password.js');
const { ffmpegBin } = await import('../src/lib/video.js');

const BASE = process.env.SMOKE_BASE_URL ?? `http://localhost:${process.env.PORT ?? 3115}`;
const DEV_KEY = process.env.DEV_ROUTES_KEY;
const OTP = process.env.OTP_DEV_CODE;
const RUN = Math.random().toString(36).slice(2, 8);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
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
const numId = (publicId) => Number(publicId.split('_')[1]);
const randPhone = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const LOTTIE = Buffer.from(JSON.stringify({ v: '5.7.4', fr: 30, ip: 0, op: 30, w: 100, h: 100, layers: [] }));
const fileForm = (fields, files) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, String(v));
  for (const [k, [buf, name, type]] of Object.entries(files)) f.append(k, new Blob([buf], { type }), name);
  return f;
};

async function login() {
  const p = { countryIso: 'IN', dialCode: '91', phone: randPhone() };
  await api('POST', '/auth/otp/send', { body: p });
  const v = await api('POST', '/auth/otp/verify', { body: { ...p, code: OTP, acceptTerms: true } });
  if (v.status !== 200) throw new Error(`login failed ${JSON.stringify(v.body)}`);
  return { token: v.body.accessToken, id: v.body.account.id };
}
async function readyUser(name) {
  const u = await login();
  await api('PATCH', '/me', { token: u.token, body: { displayName: name } });
  await api('POST', '/me/age-confirmation', { token: u.token, body: { confirmed: true } });
  return u;
}
async function approvedHost(name) {
  const u = await readyUser(name);
  const form = fileForm(
    { agreementAccepted: 'true', age: 25, fullName: `${name} Test` },
    { identity: [PNG, 'id.png', 'image/png'], ageProof: [PDF, 'p.pdf', 'application/pdf'] },
  );
  const r = await api('POST', '/host/verification', { token: u.token, form });
  if (r.status !== 200) throw new Error(`apply failed ${JSON.stringify(r.body)}`);
  await api('POST', `/dev/hosts/${u.id}/approve`, { dev: true });
  return u;
}
let biggestPackage = null;
async function giveCoins(u, times = 1) {
  if (!biggestPackage) {
    const pk = await api('GET', '/coin-packages', { token: u.token });
    biggestPackage = pk.body.items.reduce((a, b) => (b.coins > a.coins ? b : a));
  }
  for (let i = 0; i < times; i++) {
    const o = await api('POST', '/payments/orders', { token: u.token, body: { purpose: 'coins', packageId: biggestPackage.id } });
    await api('POST', `/dev/payments/orders/${o.body.id}/mark-paid`, { dev: true });
  }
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
  return { socket, events, ready, waitFor, mark: () => events.length, since: (i, ev) => events.slice(i).filter((e) => e.event === ev).map((e) => e.payload) };
}

const created = [];
async function makeAdmin(role, password) {
  const email = `wejoy-${role}-${RUN}@test.local`;
  const now = new Date();
  const [id] = await db('admins').insert({ email, name: `WeJoy ${role}`, role, password_hash: await hashPassword(password), created_at: now, updated_at: now });
  created.push(id);
  const r = await api('POST', '/admin/auth/login', { body: { email, password } });
  if (r.status !== 200) throw new Error(`admin login failed ${JSON.stringify(r.body)}`);
  const token = r.body.token;
  return {
    get: (p) => api('GET', `/admin${p}`, { token }),
    post: (p, body = {}) => api('POST', `/admin${p}`, { token, body }),
    patch: (p, body = {}) => api('PATCH', `/admin${p}`, { token, body }),
    del: (p) => api('DELETE', `/admin${p}`, { token }),
    upload: (buf, name, type) => api('POST', '/admin/uploads', { token, form: fileForm({}, { file: [buf, name, type] }) }),
  };
}

function runFfmpeg(bin, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (c) => (c === 0 ? resolve() : reject(new Error(err.slice(-400)))));
  });
}
async function testVideo(bin, seconds) {
  const out = path.join(os.tmpdir(), `wejoy-${RUN}-${seconds}s.mp4`);
  await runFfmpeg(bin, ['-y', '-f', 'lavfi', '-i', `testsrc=size=640x360:rate=25`, '-t', String(seconds), '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', out]);
  return fs.readFile(out).finally(() => fs.rm(out, { force: true }));
}
const devConfig = (body) => api('PATCH', '/dev/config', { dev: true, body });

async function main() {
  if (!DEV_KEY || !OTP) throw new Error('Needs a dev server (OTP_DEV_CODE and DEV_ROUTES_KEY in .env)');
  const PW = 'Wejoy-smoke-pass-1';
  const SA = await makeAdmin('super_admin', PW);
  const MOD = await makeAdmin('moderator', PW);
  const FIN = await makeAdmin('finance', PW);
  const SUP = await makeAdmin('support', PW);
  const originalSettings = (await SA.get('/settings')).body.settings;

  section('Config');
  const cfg = await api('GET', '/config');
  check(
    'config has the new keys and banners',
    cfg.body.newHostDays === originalSettings.newHostDays &&
      ['ratingMinCallSeconds', 'hostMaxPhotos', 'coverVideoMaxSeconds', 'roomStageSeats'].every((k) => Number.isInteger(cfg.body[k])) &&
      Array.isArray(cfg.body.banners),
    cfg.body,
  );

  section('Profile: languages, level, frame');
  const A = await readyUser('Washa');
  const langs = await api('PATCH', '/me', { token: A.token, body: { languages: ['Hindi', ' English ', 'hindi'] } });
  check('languages saved, duplicates dropped', JSON.stringify(langs.body.languages) === JSON.stringify(['Hindi', 'English']), langs.body);
  check('level 0 and no frame at first', langs.body.level === 0 && langs.body.frame === null, langs.body);
  check('too many languages -> 400', code(await api('PATCH', '/me', { token: A.token, body: { languages: ['a1', 'b2', 'c3', 'd4', 'e5', 'f6'] } })) === 'VALIDATION');
  check('languages null clears them', JSON.stringify((await api('PATCH', '/me', { token: A.token, body: { languages: null } })).body.languages) === '[]');
  await api('PATCH', '/me', { token: A.token, body: { languages: ['Hindi'] } });

  section('Host media');
  const H1 = await approvedHost('Wmaya');
  const H2 = await approvedHost('Whana');
  check('not a host -> 403', code(await api('GET', '/host/media', { token: A.token })) === 'HOST_NOT_APPROVED');
  const photo = (u, buf = PNG, name = 'p.png', type = 'image/png') => api('POST', '/host/media', { token: u.token, form: fileForm({ kind: 'photo' }, { file: [buf, name, type] }) });
  const video = (u, buf, name = 'v.mp4') => api('POST', '/host/media', { token: u.token, form: fileForm({ kind: 'video' }, { file: [buf, name, 'video/mp4'] }) });
  const p1 = await photo(H1);
  check('photo upload -> pending', p1.status === 200 && p1.body.item?.kind === 'photo' && p1.body.item.status === 'pending' && p1.body.item.url.includes('/uploads/host-media/'), p1.body);
  check('photo must be an image -> UNSUPPORTED_FORMAT', code(await photo(H1, PDF, 'x.png')) === 'UNSUPPORTED_FORMAT');
  check('kind is required -> 400', code(await api('POST', '/host/media', { token: H1.token, form: fileForm({}, { file: [PNG, 'p.png', 'image/png'] }) })) === 'VALIDATION');
  await devConfig({ hostMaxPhotos: 2 });
  const p2 = await photo(H1);
  check('second photo ok', p2.status === 200, p2.body);
  check('third photo over hostMaxPhotos -> MEDIA_LIMIT', code(await photo(H1)) === 'MEDIA_LIMIT');
  const before = await api('GET', `/hosts/${H1.id}`, { token: A.token });
  check('pending photos are not shown', Array.isArray(before.body.photos) && before.body.photos.length === 0 && before.body.coverVideoUrl === null, before.body);
  check('host card has rating fields (New)', before.body.rating === null && before.body.ratingCount === 0 && !!Date.parse(before.body.hostApprovedAt) && before.body.isBoosted === false, before.body);

  const bin = await ffmpegBin();
  let v1 = null;
  if (!bin) check('ffmpeg available for the video tests', false);
  else {
    const short = await testVideo(bin, 3);
    v1 = await video(H1, short);
    check('video upload -> pending, transcoded, with a poster', v1.status === 200 && v1.body.item?.kind === 'video' && v1.body.item.status === 'pending' && v1.body.item.url.endsWith('.mp4') && v1.body.item.thumbUrl.endsWith('.jpg') && v1.body.item.durationSeconds >= 2.5 && v1.body.item.durationSeconds <= 3.5, v1.body);
    const served = await fetch(v1.body.item?.url ?? 'http://x');
    check('video is served as mp4', served.status === 200 && /video\/mp4/.test(served.headers.get('content-type')));
    check('second video while one waits -> MEDIA_LIMIT', code(await video(H1, short)) === 'MEDIA_LIMIT');
    const long = await testVideo(bin, 18);
    check('18 s video -> VIDEO_TOO_LONG', code(await video(H2, long)) === 'VIDEO_TOO_LONG');
    check('not a video -> UNSUPPORTED_FORMAT', code(await video(H2, Buffer.alloc(4096, 7))) === 'UNSUPPORTED_FORMAT');
  }

  section('Admin: media review');
  const queue = await MOD.get('/host-media?status=pending');
  const mine = queue.body.items?.filter((m) => m.host?.id === H1.id) ?? [];
  check('pending queue has the host items, oldest first', mine.length === (v1 ? 3 : 2) && mine[0].id === p1.body.item.id, queue.body);
  check('support cannot approve -> 403', (await SUP.post(`/host-media/${p1.body.item.id}/approve`)).status === 403);
  check('counts', (await MOD.get('/host-media/counts')).body.pending >= mine.length);
  const ap1 = await MOD.post(`/host-media/${p1.body.item.id}/approve`);
  check('moderator approves a photo', ap1.body.item?.status === 'approved', ap1.body);
  check('approve again -> 409', code(await MOD.post(`/host-media/${p1.body.item.id}/approve`)) === 'INVALID_STATE');
  await MOD.post(`/host-media/${p2.body.item.id}/approve`);
  if (v1) {
    check('reject needs a reason', code(await MOD.post(`/host-media/${v1.body.item.id}/reject`, { reason: '' })) === 'VALIDATION');
    const rj = await MOD.post(`/host-media/${v1.body.item.id}/reject`, { reason: 'Face not visible' });
    check('reject video', rj.body.item?.status === 'rejected' && rj.body.item.rejectReason === 'Face not visible', rj.body);
    const notes = await api('GET', '/notifications', { token: H1.token });
    check('host got the media.rejected notification with the reason', notes.body.items?.some((n) => n.type === 'media.rejected' && n.body === 'Face not visible'), notes.body.items?.slice(0, 2));
    const mineNow = await api('GET', '/host/media', { token: H1.token });
    check('host sees the rejection reason', mineNow.body.items.some((m) => m.id === v1.body.item.id && m.status === 'rejected' && m.rejectReason === 'Face not visible'), mineNow.body);
  }
  const shown = await api('GET', `/hosts/${H1.id}`, { token: A.token });
  check('approved photos show in host order', shown.body.photos?.length === 2 && shown.body.photos[0] === p1.body.item.url && shown.body.photos[1] === p2.body.item.url, shown.body.photos);
  const order = await api('PUT', '/host/media/order', { token: H1.token, body: { ids: [p2.body.item.id, p1.body.item.id] } });
  check('reorder photos', order.status === 200 && order.body.items[0].id === p2.body.item.id, order.body);
  check('reorder with an unknown id -> 400', (await api('PUT', '/host/media/order', { token: H1.token, body: { ids: ['med_99999999'] } })).status >= 400);
  check('main photo is now the second one', (await api('GET', `/hosts/${H1.id}`, { token: A.token })).body.photos[0] === p2.body.item.url);
  const list = await api('GET', '/hosts?q=Wmaya&limit=50', { token: A.token });
  const inList = list.body.items?.find((h) => h.id === H1.id);
  check('host list carries photos and host fields', inList?.photos?.length === 2 && 'coverVideoUrl' in inList && 'popularityScore' in inList && 'level' in inList && 'frame' in inList, inList);
  if (bin) {
    const nv = await video(H1, await testVideo(bin, 2));
    await MOD.post(`/host-media/${nv.body.item.id}/approve`);
    const withVideo = await api('GET', `/hosts/${H1.id}`, { token: A.token });
    check('approved cover video shows', withVideo.body.coverVideoUrl === nv.body.item.url && withVideo.body.coverThumbUrl === nv.body.item.thumbUrl, withVideo.body);
    const nv2 = await video(H1, await testVideo(bin, 2));
    check('old cover stays while the new one waits', (await api('GET', `/hosts/${H1.id}`, { token: A.token })).body.coverVideoUrl === nv.body.item.url);
    await SA.post(`/host-media/${nv2.body.item.id}/approve`);
    const items = (await api('GET', '/host/media', { token: H1.token })).body.items;
    check('approving a new video replaces the old one', items.filter((m) => m.kind === 'video' && m.status === 'approved').length === 1 && items.some((m) => m.id === nv2.body.item.id) && !items.some((m) => m.id === nv.body.item.id), items);
    check('old video file removed', (await fetch(nv.body.item.url)).status === 404);
  }
  check('delete someone else\'s media -> 404', (await api('DELETE', `/host/media/${p1.body.item.id}`, { token: H2.token })).status === 404);
  const del = await api('DELETE', `/host/media/${p2.body.item.id}`, { token: H1.token });
  check('delete own photo', del.body.ok === true && (await api('GET', `/hosts/${H1.id}`, { token: A.token })).body.photos.length === 1, del.body);
  const hostDetail = await SA.get(`/hosts/${H1.id}`);
  check('admin host page lists the media', Array.isArray(hostDetail.body.media) && hostDetail.body.media.length >= 1 && 'rating' in hostDetail.body.user, hostDetail.body.media);
  await devConfig({ hostMaxPhotos: originalSettings.hostMaxPhotos });

  section('Ratings');
  await giveCoins(A, 3);
  await devConfig({ ratingMinCallSeconds: 2 });
  await api('PATCH', '/host/availability', { token: H1.token, body: { availability: 'online' } });
  const sH1 = connect(H1.token);
  await sH1.ready;
  const quick = await api('POST', '/calls', { token: A.token, body: { calleeId: H1.id, type: 'voice' } });
  await api('POST', `/calls/${quick.body.id}/cancel`, { token: A.token });
  check('cancelled call -> CALL_TOO_SHORT', code(await api('POST', `/calls/${quick.body.id}/rating`, { token: A.token, body: { stars: 5 } })) === 'CALL_TOO_SHORT');
  await sleep(300);
  const call = await api('POST', '/calls', { token: A.token, body: { calleeId: H1.id, type: 'voice' } });
  check('rating while ringing -> 409', code(await api('POST', `/calls/${call.body.id}/rating`, { token: A.token, body: { stars: 5 } })) === 'INVALID_STATE');
  const acc = await api('POST', `/calls/${call.body.id}/accept`, { token: H1.token });
  check('call peer for the caller is a host with host fields', acc.status === 200, acc.body);
  const callView = await api('GET', `/calls/${call.body.id}`, { token: A.token });
  check('call payload: host peer carries rating, photos', 'rating' in (callView.body.peer ?? {}) && Array.isArray(callView.body.peer.photos), callView.body.peer);
  const callViewHost = await api('GET', `/calls/${call.body.id}`, { token: H1.token });
  check('call payload: a user peer stays small', !('photos' in (callViewHost.body.peer ?? {})) && callViewHost.body.peer?.level === 0, callViewHost.body.peer);
  await sleep(3500);
  await api('POST', `/calls/${call.body.id}/end`, { token: A.token });
  check('host cannot rate -> 404', code(await api('POST', `/calls/${call.body.id}/rating`, { token: H1.token, body: { stars: 5 } })) === 'NOT_FOUND');
  check('stars 6 -> 400', code(await api('POST', `/calls/${call.body.id}/rating`, { token: A.token, body: { stars: 6 } })) === 'VALIDATION');
  const rate = await api('POST', `/calls/${call.body.id}/rating`, { token: A.token, body: { stars: 4, comment: 'Nice talk' } });
  check('rate the call', rate.status === 200 && rate.body.hostRating === 4 && rate.body.hostRatingCount === 1, rate.body);
  check('rate again -> ALREADY_RATED', code(await api('POST', `/calls/${call.body.id}/rating`, { token: A.token, body: { stars: 5 } })) === 'ALREADY_RATED');
  check('unknown call -> 404', code(await api('POST', '/calls/call_99999999/rating', { token: A.token, body: { stars: 5 } })) === 'NOT_FOUND');
  const rated = await api('GET', `/hosts/${H1.id}`, { token: A.token });
  check('host shows rating 4 (1)', rated.body.rating === 4 && rated.body.ratingCount === 1, rated.body);
  await devConfig({ ratingMinCallSeconds: originalSettings.ratingMinCallSeconds });

  section('Feeds and popularity');
  // H2 was approved long ago: Popular, not New.
  await db('users').where({ id: numId(H2.id) }).update({ host_approved_at: new Date(Date.now() - 30 * 86_400_000) });
  // The dev database keeps hosts from earlier runs: search by this run's names (q) to find ours.
  const feed = async (name, extra = '&limit=50') => (await api('GET', `/hosts?feed=${name}${extra}`, { token: A.token })).body;
  const ids = (b) => (b.items ?? []).map((h) => h.id);
  const inFeed = async (name, u, q) => ids(await feed(name, `&limit=50&q=${q}`)).includes(u.id);
  check('New has the new host, not the old one', (await inFeed('new', H1, 'Wmaya')) && !(await inFeed('new', H2, 'Whana')));
  check('Popular has the old host, not the new one', (await inFeed('popular', H2, 'Whana')) && !(await inFeed('popular', H1, 'Wmaya')));
  const fLive = await feed('live');
  check('Live: online hosts only', (await inFeed('live', H1, 'Wmaya')) && fLive.items.every((h) => h.availability === 'online'), fLive.items?.map((h) => h.availability));
  check('Live: an offline host is not there', !(await inFeed('live', H2, 'Whana')));
  const fYou = await feed('foryou');
  const rank = { online: 0, busy: 1, offline: 2 };
  check('For you: online first', fYou.items.every((h, i, a) => i === 0 || rank[a[i - 1].availability] <= rank[h.availability]), fYou.items?.map((h) => h.availability).slice(0, 10));
  check('bad feed -> 400', code(await api('GET', '/hosts?feed=hot', { token: A.token })) === 'VALIDATION');
  const page1 = await feed('foryou', '&limit=1');
  if (!page1.items) throw new Error(`feed page failed ${JSON.stringify(page1)}`);
  const page2 = await api('GET', `/hosts?feed=foryou&limit=1&cursor=${encodeURIComponent(page1.nextCursor)}`, { token: A.token });
  check('feed paging', page1.items.length === 1 && page2.body.items?.length === 1 && page2.body.items[0].id !== page1.items[0].id, [page1, page2.body]);
  check('cursor of another feed -> 400', code(await api('GET', `/hosts?feed=new&cursor=${encodeURIComponent(page1.nextCursor)}`, { token: A.token })) === 'VALIDATION');
  const job = await api('POST', '/dev/jobs/ranking', { dev: true, body: {} });
  check('ranking job runs', job.status === 200 && Number.isInteger(job.body.hosts) && Number.isInteger(job.body.levels), job.body);
  const scored = await api('GET', `/hosts/${H1.id}`, { token: A.token });
  check('host with a good call gets a score', scored.body.popularityScore > 0, scored.body.popularityScore);

  section('Admin: boost');
  check('finance cannot boost -> 403', (await FIN.post(`/hosts/${H2.id}/boost`, { isBoosted: true })).status === 403);
  check('boost over 20 -> 400', code(await MOD.post(`/hosts/${H2.id}/boost`, { boost: 21 })) === 'VALIDATION');
  check('boost a user who is not a host -> 409', code(await MOD.post(`/hosts/${A.id}/boost`, { isBoosted: true })) === 'INVALID_STATE');
  const scoreBefore = (await SA.get(`/hosts/${H2.id}`)).body.user.popularityScore;
  const boosted = await MOD.post(`/hosts/${H2.id}/boost`, { isBoosted: true, boost: 10 });
  check('boost a host', boosted.body.user?.isBoosted === true && boosted.body.user.boost === 10 && Math.abs(boosted.body.user.popularityScore - (scoreBefore + 10)) < 0.01, boosted.body.user);
  check('boosted host comes first in Popular', (await feed('popular')).items[0]?.id === H2.id, (await feed('popular', '&limit=3')).items?.map((h) => [h.id, h.isBoosted]));
  const audit = await SA.get('/audit-logs?action=host.boost');
  check('boost is in the audit log', audit.body.items?.some((a) => a.targetId === H2.id), audit.body.items?.[0]);
  const sorted = await SA.get('/hosts?verification=approved&sort=popularity&limit=100');
  check('admin host list sorted by popularity', sorted.body.items.every((h, i, a) => i === 0 || a[i - 1].popularityScore >= h.popularityScore), sorted.body.items?.slice(0, 3).map((h) => h.popularityScore));
  check('bad sort -> 400', code(await SA.get('/hosts?sort=coins')) === 'VALIDATION');
  await MOD.post(`/hosts/${H2.id}/boost`, { isBoosted: false, boost: 0 });

  section('Rooms: notice and seats');
  const B = await readyUser('Wbela');
  const C = await readyUser('Wchet');
  await giveCoins(B, 1);
  await giveCoins(H1, 1);
  check('notice with a phone number -> MESSAGE_BLOCKED', code(await api('POST', '/rooms', { token: H1.token, body: { name: 'Seats', notice: 'Call 98765 43210' } })) === 'MESSAGE_BLOCKED');
  const room = await api('POST', '/rooms', { token: H1.token, body: { name: 'Seats', notice: 'Welcome all' } });
  const R = room.body.id;
  check('room has notice, 15 empty seats', room.body.notice === 'Welcome all' && room.body.seatCount === cfg.body.roomStageSeats && room.body.seats?.length === cfg.body.roomStageSeats && room.body.seats.every((s) => s.user === null && !s.locked), room.body);
  const sA = connect(A.token);
  const sB = connect(B.token);
  const sH2 = connect(H2.token);
  await Promise.all([sA.ready, sB.ready, sH2.ready]);
  const joinA = await api('POST', `/rooms/${R}/join`, { token: A.token });
  check('join: room detail with seats, topGifters, myRequest', Array.isArray(joinA.body.seats) && Array.isArray(joinA.body.topGifters) && joinA.body.myRequest === null && JSON.stringify(joinA.body.seatRequests) === '[]' && joinA.body.hostGiftCoins === 0, joinA.body);
  check('room.listener_joined has the full user', !!(await sH1.waitFor('room.listener_joined', (p) => p.roomId === R && p.user?.id === A.id && 'level' in p.user && 'frame' in p.user)));
  await api('POST', `/rooms/${R}/join`, { token: B.token });
  await api('POST', `/rooms/${R}/join`, { token: H2.token });
  check('listener cannot change the notice -> 403', code(await api('PATCH', `/rooms/${R}`, { token: A.token, body: { notice: 'mine' } })) === 'FORBIDDEN');
  check('notice over 200 -> 400', code(await api('PATCH', `/rooms/${R}`, { token: H1.token, body: { notice: 'x'.repeat(201) } })) === 'VALIDATION');
  const pn = await api('PATCH', `/rooms/${R}`, { token: H1.token, body: { notice: 'Be kind' } });
  check('host changes the notice', pn.body.notice === 'Be kind', pn.body);
  check('room.updated carries the notice', !!(await sA.waitFor('room.updated', (p) => p.roomId === R && p.notice === 'Be kind')));

  check('host cannot ask for a seat', code(await api('POST', `/rooms/${R}/seats/request`, { token: H1.token })) === 'INVALID_STATE');
  check('outsider cannot ask -> 403', code(await api('POST', `/rooms/${R}/seats/request`, { token: C.token })) === 'FORBIDDEN');
  const req3 = await api('POST', `/rooms/${R}/seats/request`, { token: A.token, body: { seat: 3 } });
  check('ask for seat 3', req3.status === 200 && req3.body.myRequest?.seat === 3 && req3.body.seats?.length === cfg.body.roomStageSeats, req3.body);
  check('host got room.seat_request', !!(await sH1.waitFor('room.seat_request', (p) => p.roomId === R && p.request?.user?.id === A.id && p.request.seat === 3)));
  check('other listeners do not get it', !sB.events.some((e) => e.event === 'room.seat_request'));
  check('host sees the request in the room', (await api('GET', `/rooms/${R}`, { token: H1.token })).body.seatRequests?.[0]?.user?.id === A.id);
  check('the asker sees myRequest', (await api('GET', `/rooms/${R}`, { token: A.token })).body.myRequest?.seat === 3);
  const cancel = await api('POST', `/rooms/${R}/seats/request/cancel`, { token: A.token });
  check('cancel the request', cancel.body.myRequest === null, cancel.body);
  check('host got room.seat_request_cancelled', !!(await sH1.waitFor('room.seat_request_cancelled', (p) => p.roomId === R && p.userId === A.id)));
  await api('POST', `/rooms/${R}/seats/request`, { token: A.token, body: {} });
  check('listener cannot approve -> 403', code(await api('POST', `/rooms/${R}/seats/approve`, { token: B.token, body: { userId: A.id } })) === 'FORBIDDEN');
  const mark = sB.mark();
  const ap = await api('POST', `/rooms/${R}/seats/approve`, { token: H1.token, body: { userId: A.id } });
  check('approve: A on the first free seat, request gone', ap.body.seats?.[0]?.user?.id === A.id && JSON.stringify(ap.body.seatRequests) === '[]', ap.body);
  check('room.seats sent to the room', !!(await sB.waitFor('room.seats', (p) => p.roomId === R && p.seats[0]?.user?.id === A.id)) && sB.since(mark, 'room.seats').length >= 1);
  const rtcA = await api('POST', `/rooms/${R}/rtc`, { token: A.token });
  check('speaker gets a publisher role', rtcA.body.role === 'speaker' && rtcA.body.seat === 0 && rtcA.body.account === A.id, { ...rtcA.body, token: '...' });
  check('other listener stays audience', (await api('POST', `/rooms/${R}/rtc`, { token: B.token })).body.role === 'audience');
  check('ask while on a seat -> 409', code(await api('POST', `/rooms/${R}/seats/request`, { token: A.token })) === 'INVALID_STATE');
  check('approve onto a taken seat -> 409', code(await api('POST', `/rooms/${R}/seats/approve`, { token: H1.token, body: { userId: B.id, seat: 0 } })) === 'INVALID_STATE');
  check('seat out of range -> 404', code(await api('POST', `/rooms/${R}/seats/approve`, { token: H1.token, body: { userId: B.id, seat: 99 } })) === 'NOT_FOUND');
  check('approve someone not in the room -> 404', code(await api('POST', `/rooms/${R}/seats/approve`, { token: H1.token, body: { userId: C.id } })) === 'NOT_FOUND');
  const invite = await api('POST', `/rooms/${R}/seats/approve`, { token: H1.token, body: { userId: B.id, seat: 5 } });
  check('invite B straight to seat 5', invite.body.seats?.[5]?.user?.id === B.id, invite.body.seats?.[5]);
  const lock = await api('POST', `/rooms/${R}/seats/1/lock`, { token: H1.token, body: { locked: true } });
  check('lock an empty seat', lock.body.seats?.[1]?.locked === true, lock.body.seats?.[1]);
  check('lock a seat with someone -> 409', code(await api('POST', `/rooms/${R}/seats/0/lock`, { token: H1.token, body: { locked: true } })) === 'INVALID_STATE');
  check('approve onto a locked seat -> 409', code(await api('POST', `/rooms/${R}/seats/approve`, { token: H1.token, body: { userId: H2.id, seat: 1 } })) === 'INVALID_STATE');
  const hm = await api('POST', `/rooms/${R}/seats/0/mute`, { token: H1.token, body: { muted: true } });
  check('host mutes seat 0', hm.body.seats?.[0]?.muted === true && hm.body.seats[0].mutedByHost === true, hm.body.seats?.[0]);
  check('speaker cannot unmute after the host -> 403', code(await api('POST', `/rooms/${R}/seats/0/mute`, { token: A.token, body: { muted: false } })) === 'FORBIDDEN');
  check('another listener cannot mute -> 403', code(await api('POST', `/rooms/${R}/seats/0/mute`, { token: B.token, body: { muted: true } })) === 'FORBIDDEN');
  await api('POST', `/rooms/${R}/seats/0/mute`, { token: H1.token, body: { muted: false } });
  const self = await api('POST', `/rooms/${R}/seats/0/mute`, { token: A.token, body: { muted: true } });
  check('speaker mutes themselves', self.body.seats?.[0]?.muted === true && self.body.seats[0].mutedByHost === false, self.body.seats?.[0]);
  check('and unmutes', (await api('POST', `/rooms/${R}/seats/0/mute`, { token: A.token, body: { muted: false } })).body.seats?.[0]?.muted === false);
  const rm = await api('POST', `/rooms/${R}/seats/5/remove`, { token: H1.token });
  check('host takes B off seat 5', rm.body.seats?.[5]?.user === null, rm.body.seats?.[5]);
  check('B back to audience', (await api('POST', `/rooms/${R}/rtc`, { token: B.token })).body.role === 'audience');
  check('remove from an empty seat -> 409', code(await api('POST', `/rooms/${R}/seats/5/remove`, { token: H1.token })) === 'INVALID_STATE');
  await api('POST', `/rooms/${R}/seats/1/lock`, { token: H1.token, body: { locked: false } });
  await api('POST', `/rooms/${R}/seats/approve`, { token: H1.token, body: { userId: H2.id, seat: 2 } });

  section('Rooms: gifts to the host and to a host on a seat');
  const gifts = (await api('GET', '/gifts', { token: A.token })).body.items;
  const rose = gifts.find((g) => g.priceCoins === 10) ?? gifts[0];
  const crown = gifts.find((g) => g.priceCoins >= 99);
  check('gift catalog has animationUrl and fullScreen', gifts.every((g) => 'animationUrl' in g && typeof g.fullScreen === 'boolean'), gifts[0]);
  const earnBefore = (await api('GET', '/host/earnings', { token: H2.token })).body.earningsBalance;
  const m2 = sB.mark();
  const g1 = await api('POST', `/rooms/${R}/gifts`, { token: A.token, body: { giftId: rose.id, recipientId: H2.id, count: 3 } });
  check('gift x3 to the host on seat 2', g1.status === 200 && g1.body.count === 3 && g1.body.coinsCharged === rose.priceCoins * 3, g1.body);
  const ev = await sB.waitFor('room.gift', (p) => p.roomId === R && p.recipient?.id === H2.id);
  check('room.gift: id, recipient, count, total, seats, topGifters', ev && ev.id?.startsWith('rmsg_') && ev.count === 3 && ev.totalCoins === rose.priceCoins * 3 && ev.hostId === H2.id && ev.seats?.[2]?.giftCoins === rose.priceCoins * 3 && ev.topGifters?.[0]?.user?.id === A.id && ev.recipientGiftCoins === rose.priceCoins * 3, ev);
  check('only one room.gift per send', sB.since(m2, 'room.gift').length === 1);
  const earnAfter = (await api('GET', '/host/earnings', { token: H2.token })).body.earningsBalance;
  const share = cfg.body.hostSharePercent;
  check('the seat host earned the host share', earnAfter - earnBefore === Math.round((rose.priceCoins * 3 * share) / 100), [earnBefore, earnAfter]);
  check('gift to a listener who is not a host -> 400', code(await api('POST', `/rooms/${R}/gifts`, { token: B.token, body: { giftId: rose.id, recipientId: A.id } })) === 'VALIDATION');
  check('gift to yourself -> 400', code(await api('POST', `/rooms/${R}/gifts`, { token: H2.token, body: { giftId: rose.id, recipientId: H2.id } })) === 'VALIDATION');
  check('count 100 -> 400', code(await api('POST', `/rooms/${R}/gifts`, { token: A.token, body: { giftId: rose.id, count: 100 } })) === 'VALIDATION');
  const toHost = await api('POST', `/rooms/${R}/gifts`, { token: B.token, body: { giftId: crown.id } });
  check('gift to the room host (default)', toHost.status === 200 && toHost.body.count === 1, toHost.body);
  const big = await sA.waitFor('room.gift', (p) => p.roomId === R && p.recipient?.id === H1.id);
  check('a 99+ coin gift plays full screen', big?.fullScreen === true && big.topGifters[0].user.id === B.id, big);
  const hostGift = await api('POST', `/rooms/${R}/gifts`, { token: H1.token, body: { giftId: rose.id, recipientId: H2.id } });
  check('the room host can gift a host on a seat', hostGift.status === 200, hostGift.body);
  const detail = await api('GET', `/rooms/${R}`, { token: C.token });
  check('outsider can see the room (not join)', detail.status === 200 && detail.body.hostGiftCoins === crown.priceCoins && detail.body.topGifters.length >= 2, detail.body);

  section('Rooms: chat');
  const m3 = sB.mark();
  const msg = await api('POST', `/rooms/${R}/messages`, { token: A.token, body: { text: 'Hello room' } });
  check('send a message', msg.status === 200 && msg.body.message?.type === 'text' && msg.body.message.text === 'Hello room' && msg.body.message.sender?.id === A.id, msg.body);
  check('room.message to the room', !!(await sB.waitFor('room.message', (p) => p.message?.id === msg.body.message.id)) && sB.since(m3, 'room.message').length === 1);
  check('second message within a second -> 429', code(await api('POST', `/rooms/${R}/messages`, { token: A.token, body: { text: 'again' } })) === 'TOO_MANY_REQUESTS');
  await sleep(1100);
  check('phone number -> MESSAGE_BLOCKED', code(await api('POST', `/rooms/${R}/messages`, { token: B.token, body: { text: 'my no 98765-43210' } })) === 'MESSAGE_BLOCKED');
  check('link -> MESSAGE_BLOCKED', code(await api('POST', `/rooms/${R}/messages`, { token: B.token, body: { text: 'see www.example.com' } })) === 'MESSAGE_BLOCKED');
  check('domain with (dot) -> MESSAGE_BLOCKED', code(await api('POST', `/rooms/${R}/messages`, { token: B.token, body: { text: 'insta (dot) com' } })) === 'MESSAGE_BLOCKED');
  check('301 characters -> 400', code(await api('POST', `/rooms/${R}/messages`, { token: B.token, body: { text: 'a'.repeat(301) } })) === 'VALIDATION');
  const masked = await api('POST', `/rooms/${R}/messages`, { token: B.token, body: { text: 'you Chutiya, ok' } });
  check('bad word hidden as ***', masked.body.message?.text === 'you ***, ok', masked.body);
  check('outsider cannot read the chat -> 403', code(await api('GET', `/rooms/${R}/messages`, { token: C.token })) === 'FORBIDDEN');
  check('outsider cannot send -> 403', code(await api('POST', `/rooms/${R}/messages`, { token: C.token, body: { text: 'hi' } })) === 'FORBIDDEN');
  await sleep(1100);
  const hostMsg = await api('POST', `/rooms/${R}/messages`, { token: H1.token, body: { text: 'Thanks for the gifts' } });
  check('host can chat', hostMsg.status === 200);
  const hist = await api('GET', `/rooms/${R}/messages`, { token: A.token });
  const types = new Set(hist.body.items?.map((m) => m.type));
  check('history: newest first, with text, gift and join entries', hist.body.items?.[0]?.id === hostMsg.body.message.id && types.has('text') && types.has('gift') && types.has('join'), hist.body.items?.map((m) => m.type));
  const giftEntry = hist.body.items.find((m) => m.type === 'gift' && m.recipient?.id === H2.id && m.count === 3);
  check('gift entry has gift, count, recipient, same id as room.gift', giftEntry?.gift?.id === rose.id && giftEntry.id === ev?.id, giftEntry);
  const hp1 = await api('GET', `/rooms/${R}/messages?limit=2`, { token: A.token });
  const hp2 = await api('GET', `/rooms/${R}/messages?limit=2&cursor=${encodeURIComponent(hp1.body.nextCursor)}`, { token: A.token });
  check('chat paging', hp1.body.items.length === 2 && hp2.body.items.length === 2 && numId(hp2.body.items[0].id) < numId(hp1.body.items[1].id), [hp1.body, hp2.body]);

  section('Admin: room chat moderation');
  const am = await MOD.get(`/rooms/${R}/messages?type=text`);
  check('admin reads the room chat', am.body.items?.length >= 3 && am.body.items.every((m) => m.type === 'text' && m.deletedAt === null) && am.body.room?.notice === 'Be kind', am.body);
  check('support cannot delete -> 403', (await SUP.post(`/rooms/${R}/messages/${msg.body.message.id}/delete`)).status === 403);
  const m4 = sB.mark();
  const dm = await MOD.post(`/rooms/${R}/messages/${msg.body.message.id}/delete`);
  check('moderator deletes a message', dm.body.ok === true, dm.body);
  check('room.message_deleted to the room', !!(await sB.waitFor('room.message_deleted', (p) => p.messageId === msg.body.message.id && p.roomId === R)) && sB.since(m4, 'room.message_deleted').length === 1);
  check('delete again -> 409', code(await MOD.post(`/rooms/${R}/messages/${msg.body.message.id}/delete`)) === 'INVALID_STATE');
  check('deleted message gone from the app history', !(await api('GET', `/rooms/${R}/messages`, { token: B.token })).body.items.some((m) => m.id === msg.body.message.id));
  check('admin still sees it, marked deleted', (await MOD.get(`/rooms/${R}/messages`)).body.items.some((m) => m.id === msg.body.message.id && !!m.deletedAt));
  const mute = await MOD.post(`/rooms/${R}/chat-mute`, { userId: A.id, muted: true });
  check('mute A in this room', mute.body.mutedUsers?.[0]?.user?.id === A.id, mute.body);
  check('A got room.chat_muted', !!(await sA.waitFor('room.chat_muted', (p) => p.roomId === R && p.muted === true)));
  check('muted A cannot send -> CHAT_MUTED', code(await api('POST', `/rooms/${R}/messages`, { token: A.token, body: { text: 'hello?' } })) === 'CHAT_MUTED');
  check('mute again -> 409', code(await MOD.post(`/rooms/${R}/chat-mute`, { userId: A.id, muted: true })) === 'INVALID_STATE');
  await MOD.post(`/rooms/${R}/chat-mute`, { userId: A.id, muted: false });
  check('unmuted A can send', (await api('POST', `/rooms/${R}/messages`, { token: A.token, body: { text: 'back' } })).status === 200);
  check('room chat actions in the audit log', (await SA.get('/audit-logs?action=room.chat_mute')).body.items?.some((a) => a.targetId === R));

  section('Rooms: seats freed');
  const m5 = sB.mark();
  await api('POST', `/rooms/${R}/seats/leave`, { token: A.token });
  check('leave the seat (still listening)', !!(await sB.waitFor('room.seats', (p) => p.roomId === R && p.seats[0].user === null)) && (await api('POST', `/rooms/${R}/rtc`, { token: A.token })).body.role === 'audience');
  await api('POST', `/rooms/${R}/seats/approve`, { token: H1.token, body: { userId: A.id, seat: 4 } });
  await api('POST', `/rooms/${R}/leave`, { token: A.token });
  check('leaving the room frees the seat', !!(await sB.waitFor('room.seats', (p) => p.roomId === R && p.seats[4].user === null, 4000)) && sB.since(m5, 'room.listener_left').some((p) => p.user?.id === A.id));
  const m6 = sB.mark();
  await devConfig({ roomStageSeats: 2 });
  const resized = await sB.waitFor('room.seats', (p) => p.roomId === R && p.seats.length === 2);
  check('fewer stage seats: seat 2 (H2) is freed', resized && !resized.seats.some((s) => s.user?.id === H2.id), resized);
  check('room.updated says seatCount 2', !!(await sB.waitFor('room.updated', (p) => p.roomId === R && p.seatCount === 2)) && sB.since(m6, 'room.updated').length >= 1);
  await devConfig({ roomStageSeats: originalSettings.roomStageSeats });
  await api('POST', `/rooms/${R}/seats/approve`, { token: H1.token, body: { userId: B.id } });
  await api('POST', `/rooms/${R}/end`, { token: H1.token });
  const left = await db('room_seats').where({ room_id: numId(R) }).count({ n: '*' }).first();
  check('ending the room clears its seats', Number(left.n) === 0, left);

  section('Levels and frames');
  await api('POST', '/dev/jobs/ranking', { dev: true, body: {} });
  // B spent 100 coins on a gift: level 1 needs 50.
  const meB = await api('GET', '/me', { token: B.token });
  check('B has a level from coins spent', meB.body.level >= 1, meB.body.level);
  check('moderator cannot set a frame -> 403', (await MOD.post(`/users/${A.id}/frame`, { frame: 'king' })).status === 403);
  check('unknown frame -> 400', code(await FIN.post(`/users/${A.id}/frame`, { frame: 'gold' })) === 'VALIDATION');
  const fr = await FIN.post(`/users/${A.id}/frame`, { frame: 'king' });
  check('finance gives the king frame', fr.body.user?.frame === 'king', fr.body.user);
  check('the app shows it', (await api('GET', '/me', { token: A.token })).body.frame === 'king');
  check('same frame again -> 400', code(await FIN.post(`/users/${A.id}/frame`, { frame: 'king' })) === 'VALIDATION');
  check('frame null removes it', (await SA.post(`/users/${A.id}/frame`, { frame: null })).body.user?.frame === null);

  section('Admin: uploads, gifts, banners, settings');
  check('finance cannot upload -> 403', (await FIN.upload(PNG, 'b.png', 'image/png')).status === 403);
  const up = await SA.upload(PNG, 'b.png', 'image/png');
  check('upload an image', up.body.type === 'image' && up.body.url.includes('/uploads/assets/') && (await fetch(up.body.url)).status === 200, up.body);
  const lot = await SA.upload(LOTTIE, 'a.json', 'application/json');
  check('upload a Lottie animation', lot.body.type === 'animation' && lot.body.url.endsWith('.json'), lot.body);
  check('PDF -> UNSUPPORTED_FORMAT', code(await SA.upload(PDF, 'x.pdf', 'application/pdf')) === 'UNSUPPORTED_FORMAT');
  check('gift: emoji icon over 16 -> 400', code(await SA.post('/gifts', { name: `W ${RUN}`, icon: '🎁'.repeat(17), priceCoins: 5 })) === 'VALIDATION');
  check('gift: animationUrl must be a link', code(await SA.post('/gifts', { name: `W ${RUN}`, icon: '🎁', priceCoins: 5, animationUrl: 'ftp://x' })) === 'VALIDATION');
  const ng = await SA.post('/gifts', { name: `W ${RUN}`, icon: up.body.url, animationUrl: lot.body.url, priceCoins: 5, isActive: false });
  check('gift with an image icon and an animation', ng.body.gift?.icon === up.body.url && ng.body.gift.animationUrl === lot.body.url, ng.body);
  check('banner action must be known', code(await SA.post('/banners', { title: 'X', imageUrl: up.body.url, action: 'shop' })) === 'VALIDATION');
  check('banner link must be https', code(await SA.post('/banners', { title: 'X', imageUrl: up.body.url, action: 'http://example.com' })) === 'VALIDATION');
  const bn = await SA.post('/banners', { title: `Top up ${RUN}`, subtitle: 'Get 10% extra', imageUrl: up.body.url, action: 'wallet', sortOrder: 1 });
  check('create a banner', bn.body.banner?.id?.startsWith('bnr_') && bn.body.banner.action === 'wallet', bn.body);
  const withBanner = (await api('GET', '/config')).body.banners;
  check('/config lists the banner', withBanner.some((b) => b.id === bn.body.banner.id && b.title === `Top up ${RUN}` && b.imageUrl === up.body.url && b.action === 'wallet' && b.subtitle === 'Get 10% extra'), withBanner);
  await SA.patch(`/banners/${bn.body.banner.id}`, { isActive: false });
  check('hidden banner leaves /config', !(await api('GET', '/config')).body.banners.some((b) => b.id === bn.body.banner.id));
  check('finance can read banners, not change them', (await FIN.get('/banners')).status === 200 && (await FIN.post('/banners', { title: 'X', imageUrl: up.body.url })).status === 403);
  check('delete a banner', (await SA.del(`/banners/${bn.body.banner.id}`)).body.ok === true && !(await SA.get('/banners')).body.items.some((b) => b.id === bn.body.banner.id));
  check('banner create/delete audited', (await SA.get('/audit-logs?action=banner.delete')).body.items?.some((a) => a.targetId === bn.body.banner.id));
  const st = await SA.patch('/settings', { newHostDays: 7, chatBlockedWords: ['Foo', 'foo', 'bar baz'] });
  check('new settings saved (words lower-cased, no duplicates)', st.body.settings?.newHostDays === 7 && JSON.stringify(st.body.settings.chatBlockedWords) === JSON.stringify(['foo', 'bar baz']), st.body.settings);
  check('roomStageSeats 31 -> 400', code(await SA.patch('/settings', { roomStageSeats: 31 })) === 'VALIDATION');
  check('coverVideoMaxSeconds 4 -> 400', code(await SA.patch('/settings', { coverVideoMaxSeconds: 4 })) === 'VALIDATION');
  check('/config shows newHostDays 7', (await api('GET', '/config')).body.newHostDays === 7);
  await SA.patch('/settings', { newHostDays: originalSettings.newHostDays, chatBlockedWords: originalSettings.chatBlockedWords });

  for (const s of [sA, sB, sH1, sH2]) s.socket.close();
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
for (const f of failures) console.log(`  - ${f}`);
process.exit(failures.length ? 1 : 0);
