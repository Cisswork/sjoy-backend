// Host cover videos: length check, 720p H.264 MP4 and a poster frame, with ffmpeg.
// ffmpeg comes from FFMPEG_PATH, else the ffmpeg-static package (npm downloads it), else the PATH.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { env } from '../config/env.js';

const TIMEOUT_MS = 120_000;

function run(bin, args, timeoutMs = TIMEOUT_MS) {
  return new Promise((resolve) => {
    let stderr = '';
    let child;
    try {
      child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    } catch (err) {
      resolve({ code: -1, stderr: err.message });
      return;
    }
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stderr.on('data', (d) => {
      if (stderr.length < 200_000) stderr += d;
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: -1, stderr: err.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stderr });
    });
  });
}

let found;
// The ffmpeg to use, or null when there is none (video uploads then answer 503).
export async function ffmpegBin() {
  if (found !== undefined) return found;
  const candidates = [];
  if (env.ffmpegPath) candidates.push(env.ffmpegPath);
  try {
    const m = await import('ffmpeg-static');
    if (m.default && fs.existsSync(m.default)) candidates.push(m.default);
  } catch {
    // Not installed (it is an optional dependency).
  }
  candidates.push('ffmpeg');
  found = null;
  for (const bin of candidates) {
    if ((await run(bin, ['-hide_banner', '-version'], 15_000)).code === 0) {
      found = bin;
      break;
    }
  }
  return found;
}

// { durationMs, hasVideo } from ffmpeg's own report on the file, or null when it is not a video it can read.
export async function probe(bin, input) {
  const { stderr } = await run(bin, ['-hide_banner', '-i', input], 30_000);
  const d = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(stderr);
  const hasVideo = /Stream #\S+.*: Video:/.test(stderr);
  if (!d || !hasVideo) return null;
  const seconds = Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]);
  return { durationMs: Math.round(seconds * 1000) };
}

// The short side at most 720 px, even sizes, H.264 + AAC, faststart so it plays while loading.
const SCALE = "scale='if(gt(iw,ih),-2,min(720,iw))':'if(gt(iw,ih),min(720,ih),-2)'";

export async function transcode(bin, input, output, maxSeconds) {
  const r = await run(bin, [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', input,
    '-t', String(maxSeconds),
    '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', SCALE,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-profile:v', 'main', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k', '-ac', '2',
    '-movflags', '+faststart',
    output,
  ]);
  if (r.code !== 0) throw new Error(`ffmpeg transcode failed: ${r.stderr.slice(-300)}`);
}

// A JPEG from half a second in (or the first frame of a shorter clip).
export async function posterFrame(bin, input, output, durationMs) {
  const at = durationMs > 1000 ? '0.5' : '0';
  const r = await run(bin, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', at, '-i', input, '-frames:v', '1', '-q:v', '4', output]);
  if (r.code !== 0) throw new Error(`ffmpeg poster failed: ${r.stderr.slice(-300)}`);
}
