import multer from 'multer';
import { AppError } from '../lib/errors.js';

const send = (res, status, code, message) => res.status(status).json({ error: { code, message } });

export function notFoundHandler(req, res) {
  send(res, 404, 'NOT_FOUND', 'Route not found');
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (err instanceof AppError) return send(res, err.status, err.code, err.message);

  if (err instanceof multer.MulterError) {
    const messages = {
      LIMIT_FILE_SIZE: 'File is too large',
      LIMIT_UNEXPECTED_FILE: `Unexpected file field "${err.field}"`,
      LIMIT_FILE_COUNT: 'Too many files',
    };
    return send(res, 400, 'VALIDATION', messages[err.code] ?? 'Invalid upload');
  }
  if (err?.type === 'entity.parse.failed') return send(res, 400, 'VALIDATION', 'Request body is not valid JSON');
  if (err?.type === 'entity.too.large') return send(res, 400, 'VALIDATION', 'Request body is too large');
  if (err?.message === 'Multipart: Boundary not found' || err?.message === 'Unexpected end of form') {
    return send(res, 400, 'VALIDATION', 'Invalid multipart body');
  }

  console.error(`[error] ${req.method} ${req.originalUrl}`, err);
  return send(res, 500, 'INTERNAL', 'Something went wrong');
}
