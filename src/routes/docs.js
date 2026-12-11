// Swagger UI at /docs and the raw OpenAPI document at /docs/openapi.json (import it in Postman).
import { Router } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { openapi } from '../docs/openapi.js';

export function docsRouter() {
  const r = Router();
  // Default CSP plus no upgrade-insecure-requests, so the page also works on http://localhost.
  r.use(helmet.contentSecurityPolicy({ directives: { upgradeInsecureRequests: null } }));
  r.get('/openapi.json', (req, res) => res.json(openapi));
  r.use(
    '/',
    swaggerUi.serve,
    swaggerUi.setup(openapi, {
      customSiteTitle: 'SJoy API',
      swaggerOptions: {
        persistAuthorization: true,
        displayRequestDuration: true,
        docExpansion: 'none',
        filter: true,
        validatorUrl: null,
      },
    }),
  );
  return r;
}
