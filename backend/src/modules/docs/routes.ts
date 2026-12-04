import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import YAML from 'yaml';

export const docsRouter = Router();

function loadOpenApiSpec(): Record<string, unknown> {
  const candidates = [
    path.resolve(process.cwd(), 'docs', 'openapi.yaml'),
    path.resolve(process.cwd(), '..', 'docs', 'openapi.yaml'),
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../docs/openapi.yaml'),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      return YAML.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    }
  }
  return {
    openapi: '3.0.3',
    info: { title: 'InsureCore API', version: '1.0.0' },
  };
}

docsRouter.get('/openapi.json', (_req, res) => {
  res.json(loadOpenApiSpec());
});

docsRouter.get('/docs', (_req, res) => {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>InsureCore API Docs</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    window.ui = SwaggerUIBundle({ url: '/api/v1/openapi.json', dom_id: '#swagger-ui' });
  </script>
</body>
</html>`);
});
