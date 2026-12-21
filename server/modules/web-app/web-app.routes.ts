import path from 'node:path';

import express from 'express';
import type { RequestHandler, Response } from 'express';

import { asyncHandler } from '@/shared/index.js';
import { stripApplicationPrefix } from '@/modules/deployment/index.js';
import { readApplicationHtml, readApplicationManifest } from '@/modules/web-app/web-app.service.js';
import { createCompressedAssetsMiddleware } from '@/modules/web-app/compressed-assets.middleware.js';

type WebAppOptions = {
  applicationRoot: string;
  prefix: string;
  developmentUrl: (hostname: string) => string;
};

function preventHtmlCaching(response: Response) {
  response.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  response.setHeader('Pragma', 'no-cache');
  response.setHeader('Expires', '0');
}

/** Server startup installs this before HTTP routes. It accepts direct and gateway-stripped requests using the same logical routes. */
export function createApplicationPrefixMiddleware(prefix: string): RequestHandler {
  return (request, _response, next) => {
    const originalUri = request.headers['x-original-uri'];
    request.url = stripApplicationPrefix(request.url, prefix, typeof originalUri === 'string' ? originalUri : undefined);
    next();
  };
}

/** Server startup uses this module to serve public resources, built assets and the SPA document after all API routes. */
export function createWebAppRouter({ applicationRoot, prefix, developmentUrl }: WebAppOptions) {
  const router = express.Router();
  if (prefix) {
    router.get('/manifest.json', asyncHandler(async (_request, response) => {
      response.setHeader('Cache-Control', 'no-store');
      response.json(await readApplicationManifest(applicationRoot, prefix));
    }));
    router.get('/api-docs.html', asyncHandler(async (_request, response) => {
      const html = await readApplicationHtml(path.join(applicationRoot, 'public', 'api-docs.html'), prefix);
      if (html === null) { response.status(404).send('Not found'); return; }
      preventHtmlCaching(response);
      response.type('html').send(html);
    }));
  }

  router.use('/assets', createCompressedAssetsMiddleware(path.resolve(applicationRoot, 'dist', 'assets')));
  router.use(express.static(path.join(applicationRoot, 'public')));
  router.use(express.static(path.join(applicationRoot, 'dist'), {
    // The index must pass through runtime deployment configuration, even at /.
    index: false,
    setHeaders: (response, filePath) => {
      if (filePath.endsWith('.html')) preventHtmlCaching(response);
      else if (/\.(js|css|woff2?|ttf|eot|svg|png|jpg|jpeg|gif|ico)$/.test(filePath)) {
        response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    },
  }));

  router.get('*', asyncHandler(async (request, response) => {
    if (path.extname(request.path)) { response.status(404).send('Not found'); return; }
    const html = await readApplicationHtml(path.join(applicationRoot, 'dist', 'index.html'), prefix);
    if (html !== null) {
      preventHtmlCaching(response);
      response.type('html').send(html);
    } else if (prefix) {
      response.status(503).send('Build the frontend before using --prefix.');
    } else {
      response.redirect(developmentUrl(request.hostname));
    }
  }));
  return router;
}
