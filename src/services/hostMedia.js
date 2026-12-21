// A host's gallery photos and cover video (/host/media). Every upload waits for an admin
// (Host media in the panel); only approved items show in the host list and profile.
// Up to hostMaxPhotos photos (pending and approved count) and one cover video: a new video waits
// for review next to the approved one and replaces it once approved.
import fs from 'node:fs/promises';
import path from 'node:path';
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { notFound, validation, mediaLimit, videoTooLong, unsupportedFormat, videoUnavailable } from '../lib/errors.js';
import { z, parse } from '../lib/validate.js';
import { parseId, toId, PREFIX } from '../lib/ids.js';
import { withTx } from '../lib/tx.js';
import { mediaUrl, sniffType, storeFile } from '../lib/files.js';
import { ffmpegBin, posterFrame, probe, transcode } from '../lib/video.js';
import { getSettings } from './settings.js';
import { NO_MEDIA } from './serializers.js';

export const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
export const VIDEO_MAX_BYTES = 100 * 1024 * 1024;
const PHOTO_EXT = { jpeg: 'jpg', png: 'png', webp: 'webp' };
const dirOf = (userId) => `host-media/${userId}`;

export function serializeMedia(m) {
  return {
    id: toId(PREFIX.media, m.id),
    kind: m.kind,
    url: mediaUrl(m.file),
    thumbUrl: m.kind === 'video' ? mediaUrl(m.thumb_file) : mediaUrl(m.file),
    status: m.status,
    rejectReason: m.status === 'rejected' ? m.reject_reason : null,
    durationSeconds: m.duration_ms ? Math.round(m.duration_ms / 100) / 10 : null,
    createdAt: m.created_at ? new Date(m.created_at).toISOString() : null,
  };
}

// Photos in the host's order (main first), then the video(s) newest first.
const ordered = (q) => q.orderByRaw("kind = 'video'").orderBy([{ column: 'sort_order' }, { column: 'id' }]);

export async function removeFiles(rows) {
  const files = rows.flatMap((m) => [m.file, m.thumb_file]).filter(Boolean);
  await Promise.all(files.map((f) => fs.rm(path.join(env.uploadsDir, f), { force: true }).catch(() => {})));
}

// Approved photos (in order, at most hostMaxPhotos) and the approved cover video, per host.
export async function approvedMedia(userIds) {
  const ids = [...new Set(userIds.filter(Boolean))];
  const out = new Map();
  if (!ids.length) return out;
  const [rows, settings] = await Promise.all([
    ordered(db('host_media').whereIn('user_id', ids).where({ status: 'approved' })),
    getSettings(),
  ]);
  for (const m of rows) {
    if (!out.has(m.user_id)) out.set(m.user_id, { photos: [], coverVideoUrl: null, coverThumbUrl: null });
    const media = out.get(m.user_id);
    if (m.kind === 'photo' && media.photos.length < settings.hostMaxPhotos) media.photos.push(mediaUrl(m.file));
    if (m.kind === 'video' && !media.coverVideoUrl) {
      media.coverVideoUrl = mediaUrl(m.file);
      media.coverThumbUrl = mediaUrl(m.thumb_file);
    }
  }
  return out;
}

export const mediaOf = (map, userId) => map.get(userId) ?? NO_MEDIA;

// GET /host/media: everything, pending and rejected too.
export async function listMyMedia(user) {
  const rows = await ordered(db('host_media').where({ user_id: user.id }));
  return { items: rows.map(serializeMedia) };
}

const kindSchema = z.object({ kind: z.enum(['photo', 'video'], 'kind must be photo or video') });

async function readHead(file) {
  const fh = await fs.open(file, 'r');
  try {
    const buf = Buffer.alloc(16);
    const { bytesRead } = await fh.read(buf, 0, 16, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

// MP4, MOV and 3GP start with an ftyp box; WebM and MKV with the EBML header.
function isVideoContainer(head) {
  if (head.length >= 12 && head.subarray(4, 8).toString('latin1') === 'ftyp') return true;
  return head.length >= 4 && head.readUInt32BE(0) === 0x1a45dfa3;
}

async function savePhoto(user, file, settings) {
  if (file.size > PHOTO_MAX_BYTES) throw validation('A photo can be at most 10 MB');
  const buf = await fs.readFile(file.path);
  const kind = sniffType(buf);
  if (!PHOTO_EXT[kind]) throw unsupportedFormat('Photos must be JPEG, PNG or WebP');
  const stored = await storeFile(env.uploadsDir, dirOf(user.id), PHOTO_EXT[kind], buf);
  try {
    return await withTx(async (trx) => {
      await trx('users').where({ id: user.id }).forUpdate().first('id');
      const counts = await trx('host_media').where({ user_id: user.id, kind: 'photo' }).whereNot({ status: 'rejected' }).count({ n: '*' }).first();
      if (Number(counts.n) >= settings.hostMaxPhotos) {
        throw mediaLimit(`You can have at most ${settings.hostMaxPhotos} photos. Delete one first.`);
      }
      const last = await trx('host_media').where({ user_id: user.id, kind: 'photo' }).max({ m: 'sort_order' }).first();
      const [id] = await trx('host_media').insert({
        user_id: user.id,
        kind: 'photo',
        file: stored,
        status: 'pending',
        sort_order: Number(last?.m ?? -1) + 1,
        created_at: new Date(),
      });
      return id;
    });
  } catch (err) {
    await removeFiles([{ file: stored }]);
    throw err;
  }
}

async function saveVideo(user, file, settings) {
  if (!isVideoContainer(await readHead(file.path))) throw unsupportedFormat('Videos must be MP4, MOV, 3GP, WebM or MKV');
  const bin = await ffmpegBin();
  if (!bin) throw videoUnavailable();
  const info = await probe(bin, file.path);
  if (!info) throw unsupportedFormat('This video file cannot be read');
  const max = settings.coverVideoMaxSeconds;
  if (info.durationMs > (max + 1) * 1000) throw videoTooLong(max);
  if (await db('host_media').where({ user_id: user.id, kind: 'video', status: 'pending' }).first('id')) {
    throw mediaLimit('Your last video is still waiting for review. Delete it to upload another one.');
  }

  const dir = path.join(env.uploadsDir, dirOf(user.id));
  await fs.mkdir(dir, { recursive: true });
  const base = path.basename(file.path).replace(/[^a-zA-Z0-9]/g, '').slice(0, 40) || String(Date.now());
  const name = `${base}${Date.now().toString(36)}`;
  const stored = { file: `${dirOf(user.id)}/${name}.mp4`, thumb_file: `${dirOf(user.id)}/${name}.jpg` };
  try {
    await transcode(bin, file.path, path.join(env.uploadsDir, stored.file), max);
    await posterFrame(bin, path.join(env.uploadsDir, stored.file), path.join(env.uploadsDir, stored.thumb_file), info.durationMs);
    return await withTx(async (trx) => {
      await trx('users').where({ id: user.id }).forUpdate().first('id');
      // Checked again under the lock: two uploads at once keep only one waiting.
      if (await trx('host_media').where({ user_id: user.id, kind: 'video', status: 'pending' }).first('id')) {
        throw mediaLimit('Your last video is still waiting for review. Delete it to upload another one.');
      }
      const [id] = await trx('host_media').insert({
        user_id: user.id,
        kind: 'video',
        ...stored,
        duration_ms: Math.min(info.durationMs, max * 1000),
        status: 'pending',
        created_at: new Date(),
      });
      return id;
    });
  } catch (err) {
    await removeFiles([stored]);
    throw err;
  }
}

// POST /host/media (multipart: kind, file)
export async function uploadMedia(user, body, file) {
  try {
    const { kind } = parse(kindSchema, body ?? {});
    if (!file) throw validation('file is required');
    const settings = await getSettings();
    const id = kind === 'photo' ? await savePhoto(user, file, settings) : await saveVideo(user, file, settings);
    return { item: serializeMedia(await db('host_media').where({ id }).first()) };
  } finally {
    if (file?.path) await fs.rm(file.path, { force: true }).catch(() => {});
  }
}

async function ownMedia(user, idParam) {
  const id = parseId(PREFIX.media, idParam);
  const m = id ? await db('host_media').where({ id, user_id: user.id }).first() : null;
  if (!m) throw notFound('Media not found');
  return m;
}

// DELETE /host/media/:id
export async function deleteMedia(user, idParam) {
  const m = await ownMedia(user, idParam);
  await db('host_media').where({ id: m.id }).del();
  await removeFiles([m]);
  return { ok: true };
}

// PUT /host/media/order { ids }: photo ids, main first. Photos left out keep their order after these.
export async function reorderMedia(user, body) {
  const { ids } = parse(
    z.object({ ids: z.array(z.string('Each id must be text'), 'ids must be a list of photo ids').min(1, 'Send at least one id').max(50, 'Too many ids') }),
    body,
  );
  const wanted = ids.map((v) => parseId(PREFIX.media, v));
  if (wanted.some((x) => !x) || new Set(wanted).size !== wanted.length) throw validation('ids must be different med_ ids');
  await withTx(async (trx) => {
    const photos = await trx('host_media').where({ user_id: user.id, kind: 'photo' }).orderBy([{ column: 'sort_order' }, { column: 'id' }]).forUpdate();
    const mine = new Set(photos.map((p) => p.id));
    const unknown = wanted.filter((x) => !mine.has(x));
    if (unknown.length) throw validation(`Not one of your photos: ${unknown.map((x) => toId(PREFIX.media, x)).join(', ')}`);
    const order = [...wanted, ...photos.map((p) => p.id).filter((x) => !wanted.includes(x))];
    for (const [i, id] of order.entries()) await trx('host_media').where({ id }).update({ sort_order: i });
  });
  return listMyMedia(user);
}

// Account deleted: the gallery goes at once (it is public).
export async function deleteAllMedia(userId) {
  const rows = await db('host_media').where({ user_id: userId });
  if (!rows.length) return;
  await db('host_media').where({ user_id: userId }).del();
  await removeFiles(rows);
}
