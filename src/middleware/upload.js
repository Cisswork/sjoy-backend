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
