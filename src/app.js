import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import { apiRouter } from './routes/index.js';
import { docsRouter } from './routes/docs.js';
import { notFoundHandler, errorHandler } from './middleware/errors.js';
import { pageHtml } from './services/legal.js';
import { deleteAccountWeb } from './routes/deleteAccountWeb.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (env.trustProxy) app.set('trust proxy', env.trustProxy);

  // Images and voice notes are loaded cross-origin by the admin panel.
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(cors({ origin: env.corsOrigins.length ? env.corsOrigins : !env.isProd }));
  app.use(morgan(env.isProd ? 'combined' : 'dev'));
  // Webhooks are checked against the exact bytes that arrived, so keep them.
  app.use(
    express.json({
      limit: '100kb',
      verify: (req, res, buf) => {
        if (req.originalUrl.startsWith('/v1/webhooks/')) req.rawBody = buf;
      },
    }),
  );

  // Avatars and voice notes. KYC documents live in storage/private and are never served.
  app.use('/uploads', express.static(env.uploadsDir, { index: false, dotfiles: 'deny', maxAge: '7d' }));

  app.get('/health', (req, res) => res.json({ ok: true }));
  // Legal pages for the app's WebView and the store listings: /pages/terms, /pages/privacy,
  // /pages/guidelines, /pages/host-agreement, /pages/delete-account. Plain HTML, no scripts.
  app.get('/pages/:slug', async (req, res, next) => {
    const html = await pageHtml(req.params.slug);
    if (!html) return next();
    res
      .set({
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data: https:; base-uri 'none'; form-action 'none'",
        'Cache-Control': 'no-cache',
      })
      .type('html')
      .send(html);
  });
  // Delete an account in a browser, without the app (the Delete account page links here).
  app.use('/account/delete', deleteAccountWeb());
  if (env.apiDocs) app.use('/docs', docsRouter());
  app.use('/v1', apiRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
