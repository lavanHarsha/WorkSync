import { dirname } from 'node:path';
import { Router } from 'express';
import helmet from 'helmet';
import { openApi } from '../docs/openApi';

const router = Router();
const assets = dirname(require.resolve('swagger-ui-dist/swagger-ui.css'));

// Swagger UI uses inline styles for its controls. All scripts are same-origin files.
router.use(helmet.contentSecurityPolicy({ directives: {
  scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], connectSrc: ["'self'"],
  imgSrc: ["'self'", 'data:'], upgradeInsecureRequests: null,
} }));

router.get('/openapi.json', (_req, res) => res.json(openApi));
router.get('/swagger-ui.css', (_req, res) => res.sendFile('swagger-ui.css', { root: assets }));
router.get('/swagger-ui-bundle.js', (_req, res) => res.sendFile('swagger-ui-bundle.js', { root: assets }));
router.get('/swagger-init.js', (_req, res) => res.type('js').send(`
  SwaggerUIBundle({ url: '/api/docs/openapi.json', dom_id: '#swagger-ui',
    validatorUrl: null, persistAuthorization: false });
`));
router.get('/', (_req, res) => res.type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>WorkSync API</title><link rel="stylesheet" href="/api/docs/swagger-ui.css"></head>
<body><main id="swagger-ui"></main><script defer src="/api/docs/swagger-ui-bundle.js"></script>
<script defer src="/api/docs/swagger-init.js"></script></body></html>`));

export default router;
