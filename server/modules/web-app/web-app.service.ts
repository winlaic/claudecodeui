import fs from 'node:fs/promises';
import path from 'node:path';

import { withApplicationPrefix } from '@/modules/deployment/index.js';

/** Used by web-app routes to scope the built document without rebuilding or changing document.baseURI. */
export function scopeApplicationHtml(html: string, prefix: string): string {
  const escapedPrefix = prefix.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const scoped = html.replace(/\b(src|href|action|poster)="([^"]*)"/g, (attribute, name: string, value: string) => {
    const absolute = value.startsWith('./') ? `/${value.slice(2)}` : value;
    const url = withApplicationPrefix(absolute, prefix);
    return url === value ? attribute : `${name}="${escapedPrefix}${url.slice(prefix.length)}"`;
  });
  // Relative build assets must be anchored at / even when a root SPA is refreshed on /session/id.
  if (!prefix) return scoped;
  const value = JSON.stringify(prefix).replace(/</g, '\\u003c');
  return scoped.replace(/<head(?:\s[^>]*)?>/i, head => `${head}<script>window.__ROUTER_BASENAME__=${value};</script>`);
}

/** Used by web-app routes to load owned HTML resources; a missing frontend build remains distinguishable from an I/O failure. */
export async function readApplicationHtml(filePath: string, prefix: string): Promise<string | null> {
  try {
    return scopeApplicationHtml(await fs.readFile(filePath, 'utf8'), prefix);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Used by web-app routes to give each deployment its own PWA launch URL, identity, scope and icon URLs. */
export async function readApplicationManifest(applicationRoot: string, prefix: string): Promise<Record<string, unknown>> {
  const manifest = JSON.parse(await fs.readFile(path.join(applicationRoot, 'public', 'manifest.json'), 'utf8')) as Record<string, unknown>;
  const startUrl = typeof manifest.start_url === 'string' ? manifest.start_url : '/';
  return {
    ...manifest,
    id: withApplicationPrefix(typeof manifest.id === 'string' ? manifest.id : '/', prefix),
    start_url: withApplicationPrefix(startUrl, prefix),
    scope: `${prefix}/`,
    icons: Array.isArray(manifest.icons) ? manifest.icons.map((icon: Record<string, unknown>) => ({
      ...icon,
      src: typeof icon.src === 'string' ? withApplicationPrefix(icon.src, prefix) : icon.src,
    })) : manifest.icons,
  };
}
