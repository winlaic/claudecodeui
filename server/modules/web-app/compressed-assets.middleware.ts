import { stat } from 'node:fs/promises';
import path from 'node:path';

import type { RequestHandler } from 'express';

/** Web App serves build-generated encodings; APIs and images keep their existing transport semantics. */
export function createCompressedAssetsMiddleware(directory: string): RequestHandler {
  return async (request, response, next) => {
    if (!['GET', 'HEAD'].includes(request.method) || !/^\/[\w.-]+\.(js|css)$/.test(request.path)) { next(); return; }
    response.vary('Accept-Encoding');
    if (!request.headers['accept-encoding'] || request.headers.range) { next(); return; }
    const source = path.join(directory, request.path.slice(1));
    try {
      const original = await stat(source);
      // Respect quality weights and explicit identity preference, including q=0 exclusions.
      const available = ['br', 'gzip', 'identity'];
      while (available.length) {
        const encoding = request.acceptsEncodings(...available);
        if (!encoding || encoding === 'identity') break;
        available.splice(available.indexOf(encoding), 1);
        const encoded = `${source}.${encoding === 'br' ? 'br' : 'gz'}`;
        const metadata = await stat(encoded).catch(() => null);
        if (!metadata?.isFile() || metadata.mtimeMs < original.mtimeMs) continue;
        response.type(path.extname(source));
        response.setHeader('Content-Encoding', encoding);
        response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        response.sendFile(encoded, error => { if (error) next(error); });
        return;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') { next(error); return; }
    }
    next();
  };
}
