import os from 'node:os';
import multer from 'multer';

export const MB = 1024 * 1024;

// Files stay in memory; the service checks the real type and writes them to disk.
export function uploadSingle(field, maxBytes) {
  return multer({ storage: multer.memoryStorage(), limits: { fileSize: maxBytes, files: 1, fields: 10 } }).single(field);
}

export function uploadFields(fields, maxBytes) {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: fields.length, fields: 10 },
  }).fields(fields.map((name) => ({ name, maxCount: 1 })));
}

// Big files (host videos) go to a temp file instead of memory: req.file.path. The service deletes it.
export function uploadToDisk(field, maxBytes) {
  return multer({ storage: multer.diskStorage({ destination: os.tmpdir() }), limits: { fileSize: maxBytes, files: 1, fields: 10 } }).single(field);
}
