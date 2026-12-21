import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env.js';

// Detects the real file type from its first bytes. The client's mimetype is not trusted.
export function sniffType(buf) {
  if (!buf || buf.length < 4) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'png';
  }
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (buf.length >= 12 && buf.subarray(4, 8).toString('latin1') === 'ftyp') return 'm4a';
  if (buf[0] === 0xff && (buf[1] & 0xf6) === 0xf0) return 'aac'; // ADTS
  if (buf.subarray(0, 3).toString('latin1') === 'ID3') return 'aac';
  return null;
}

// Saves a buffer under baseDir/subdir with a random name. Returns "subdir/name.ext".
export async function storeFile(baseDir, subdir, ext, buf) {
  const dir = path.join(baseDir, subdir);
  await fs.mkdir(dir, { recursive: true });
  const name = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
  await fs.writeFile(path.join(dir, name), buf);
  return `${subdir}/${name}`.replace(/\\/g, '/');
}

// Public files are stored as relative paths and served from /uploads.
export function mediaUrl(stored) {
  if (!stored) return '';
  if (/^https?:\/\//.test(stored)) return stored;
  return `${env.publicBaseUrl}/uploads/${stored}`;
}

// Private media (voice notes) live in storage/private and are served by /v1/media with a signed,
// expiring link, so a player can load them without an auth header but a leaked link dies.
export const MEDIA_URL_TTL_SECONDS = 24 * 3600;
const mediaKey = crypto.hkdfSync('sha256', env.jwtAccessSecret, Buffer.alloc(0), 'sjoy-media-url-v1', 32);
const mediaSig = (stored, exp) =>
  crypto.createHmac('sha256', Buffer.from(mediaKey)).update(`${stored}\n${exp}`).digest('base64url');

export function signedMediaUrl(stored, now = Date.now()) {
  if (!stored) return '';
  const exp = Math.floor(now / 1000) + MEDIA_URL_TTL_SECONDS;
  return `${env.publicBaseUrl}/v1/media/${stored}?exp=${exp}&sig=${mediaSig(stored, exp)}`;
}

export function verifyMediaSignature(stored, exp, sig, now = Date.now()) {
  const e = Number(exp);
  if (!Number.isSafeInteger(e) || e * 1000 <= now || typeof sig !== 'string') return false;
  const given = Buffer.from(sig);
  const expected = Buffer.from(mediaSig(stored, e));
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
