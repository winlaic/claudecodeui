import { pipeline } from 'node:stream/promises';

import { Router, type Response } from 'express';

import { withApplicationPrefix } from '@/modules/deployment/index.js';
import { createDownloadGrant, takeDownload } from '@/modules/downloads/downloads.service.js';

const COOKIE = 'cloudcli_download';

function cookieOptions(response: Response, id: string) {
  const request = response.req;
  return {
    // Each transfer has its own path, including behind a prefix-stripping gateway.
    path: withApplicationPrefix(`/api/downloads/${id}`, response.app.locals.applicationPrefix || ''),
    httpOnly: true,
    sameSite: 'strict' as const,
    secure: request.secure || request.get('x-forwarded-proto')?.split(',')[0].trim() === 'https',
  };
}

/** Authenticated asset and workspace routes return only the public id in JSON.
 * The separate proof travels in a host-only cookie scoped to this download.
 */
export function issueDownload(response: Response, ...source: Parameters<typeof createDownloadGrant>) {
  const { id, proof, maxAge } = createDownloadGrant(...source);
  response.set('Cache-Control', 'private, no-store');
  response.cookie(COOKIE, proof, { ...cookieOptions(response, id), maxAge });
  return id;
}

/** Mounted by the server entrypoint for native browser downloads using single-use grants. */
export const downloadRoutes = Router();

downloadRoutes.get('/:id', async (request, response) => {
  response.set('Cache-Control', 'private, no-store, no-transform');
  response.set('Cross-Origin-Resource-Policy', 'same-origin');
  response.set('Referrer-Policy', 'no-referrer');
  if (request.method !== 'GET') return response.sendStatus(405);
  const site = request.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return response.sendStatus(404);
  const cookie = request.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(`${COOKIE}=`));
  const grant = takeDownload(request.params.id, cookie?.slice(COOKIE.length + 1));
  if (!grant) return response.sendStatus(404);
  response.clearCookie(COOKIE, cookieOptions(response, request.params.id));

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
