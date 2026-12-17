import { Router } from 'express';
import { env } from '../config/env.js';
import { getSettings, publicConfig } from '../services/settings.js';
import authRoutes from './auth.js';
import meRoutes from './me.js';
import hostRoutes from './host.js';
import userRoutes from './user.js';
import devRoutes from './dev.js';
import mediaRoutes from './media.js';
import adminRoutes from './admin.js';
import webhookRoutes from './webhooks.js';

export function apiRouter() {
  const r = Router();
  r.get('/', (req, res) =>
    res.json({ name: 'SJoy API', version: 'v1', docs: env.apiDocs ? `${env.publicBaseUrl}/docs` : null }),
  );
  r.get('/health', (req, res) => res.json({ ok: true }));
  r.get('/config', async (req, res) => res.json(publicConfig(await getSettings())));
  r.use('/media', mediaRoutes);
  r.use('/auth', authRoutes);
  r.use('/me', meRoutes);
  r.use('/host', hostRoutes);
  r.use('/admin', adminRoutes);
  r.use('/webhooks', webhookRoutes);
  if (env.devRoutesKey) r.use('/dev', devRoutes);
  r.use(userRoutes);
  return r;
}
