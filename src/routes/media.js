// Private media behind signed links (see signedMediaUrl). No auth header needed: the signature
// is the permission, and it expires. Supports Range requests for audio players.
import path from 'node:path';
import { Router } from 'express';
import { env } from '../config/env.js';
import { AppError, notFound } from '../lib/errors.js';
import { verifyMediaSignature } from '../lib/files.js';

const router = Router();

const VOICE_TYPES = { m4a: 'audio/mp4', aac: 'audio/aac' };

router.get('/voice/:name', (req, res, next) => {
  const m = /^[a-f0-9]{32}\.(m4a|aac)$/.exec(req.params.name);
  if (!m) throw notFound('File not found');
  const stored = `voice/${req.params.name}`;
  if (!verifyMediaSignature(stored, req.query.exp, req.query.sig)) {
    throw new AppError(403, 'LINK_EXPIRED', 'This link has expired. Reload the conversation.');
  }
  res.set({ 'Content-Type': VOICE_TYPES[m[1]], 'Cache-Control': 'private, max-age=3600' });
  res.sendFile(req.params.name, { root: path.join(env.privateDir, 'voice'), dotfiles: 'deny' }, (err) => {
    if (err && !res.headersSent) next(notFound('File not found'));
  });
});

export default router;
