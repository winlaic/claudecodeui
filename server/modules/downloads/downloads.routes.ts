import { pipeline } from 'node:stream/promises';

import { Router } from 'express';

import { takeDownload } from '@/modules/downloads/downloads.service.js';

/** Mounted by the server entrypoint for native browser downloads using single-use grants. */
export const downloadRoutes = Router();

downloadRoutes.get('/:id', async (request, response) => {
  response.set('Cache-Control', 'private, no-store, no-transform');
  if (request.method !== 'GET') return response.sendStatus(405);
  const grant = takeDownload(request.params.id);
  if (!grant) return response.sendStatus(404);

  try {
    response.attachment(grant.name).type('application/octet-stream');
    response.set('X-Content-Type-Options', 'nosniff');
    const { stream, size } = await grant.open();
    response.set('Content-Length', String(size));
    // Forward disconnects to the source so cancelling in the browser stops disk reads.
    await pipeline(stream, response);
  } catch {
    if (!response.headersSent && !response.destroyed) {
      response.removeHeader('Content-Disposition');
      response.removeHeader('Content-Length');
      response.sendStatus(404);
    }
  }
});
