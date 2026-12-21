// Files for the panel's own content: banner images, gift icons and gift animations (Lottie JSON).
// POST /admin/uploads returns a public URL to put in the banner or gift. Files are kept: an old
// URL may still be in an app's cache.
import { env } from '../../config/env.js';
import { validation, unsupportedFormat } from '../../lib/errors.js';
import { mediaUrl, sniffType, storeFile } from '../../lib/files.js';

export const ASSET_MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_EXT = { jpeg: 'jpg', png: 'png', webp: 'webp' };

// A Lottie file is a JSON object with a version ("v") and layers.
function isLottie(buf) {
  if (buf[0] !== 0x7b && buf[0] !== 0xef) return false; // "{" or a UTF-8 BOM
  try {
    const v = JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, ''));
    return !!v && typeof v === 'object' && !Array.isArray(v) && Array.isArray(v.layers) && 'v' in v;
  } catch {
    return false;
  }
}

// POST /admin/uploads (multipart, field "file")
export async function uploadAsset(file) {
  if (!file?.buffer?.length) throw validation('Choose a file to upload');
  const buf = file.buffer;
  let ext = IMAGE_EXT[sniffType(buf)];
  if (!ext && buf.subarray(0, 4).toString('latin1') === 'GIF8') ext = 'gif';
  let type = 'image';
  if (!ext && isLottie(buf)) {
    ext = 'json';
    type = 'animation';
  }
  if (!ext) throw unsupportedFormat('Upload a JPG, PNG, WebP or GIF image, or a Lottie JSON animation');
  const stored = await storeFile(env.uploadsDir, 'assets', ext, buf);
  return { url: mediaUrl(stored), type, bytes: buf.length };
}
