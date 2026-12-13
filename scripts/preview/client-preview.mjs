import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { preview } from 'vite';

const DEFAULT_BACKEND_URL = new URL('http://localhost:3001');
DEFAULT_BACKEND_URL.hostname = '127.0.0.1';

/** Preview deployments explicitly set the existing router basename and scope HTML assets; service workers stay out of the shared preview origin. */
export function previewHtml(html, basePath) {
  const base = basePath.replace(/\/+$/, '');
  const scoped = html
    .replace(/(href|src)="(?:\/(?!\/)|\.\/)/g, `$1="${base}/`)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, script => script.includes('navigator.serviceWorker.register') ? '' : script);
  const value = JSON.stringify(base).replace(/</g, '\\u003c');
  // Keep document.baseURI at the current route so rdev's SVG url(#filter) remains a local fragment.
  return scoped.replace('</head>', `<script>window.__ROUTER_BASENAME__=${value};</script></head>`);
}

/** Vite owns HTTP/WebSocket proxying; this hook only normalizes the optional deployment prefix and serves the scoped SPA document. */
export async function startClientPreview({ root = process.cwd(), port = 8813, host = '0.0.0.0', backendUrl = DEFAULT_BACKEND_URL.href, basePath = '', publicHost = '' } = {}) {
  const base = basePath.replace(/\/+$/, '');
  if (base && (!base.startsWith('/') || new URL(base, 'http://localhost').pathname !== base)) throw new Error('base-path must be a normalized absolute URL path');
  const indexPath = path.join(root, 'dist/index.html');
  if (!fs.existsSync(indexPath)) throw new Error('Build the client before starting the preview');
  const html = previewHtml(fs.readFileSync(indexPath, 'utf8'), base);
  const routes = ['/api', '/ws', '/shell'];
  const stripBase = url => base && (url === base || url.startsWith(`${base}/`)) ? url.slice(base.length) || '/' : url;
  // Upgrade requests bypass Connect middleware. Vite must match and rewrite both prefixed and gateway-stripped transport URLs.
  const contexts = base ? [...routes, ...routes.map(route => `${base}${route}`)] : routes;
  const proxy = Object.fromEntries(contexts.map(route => [route, {
    target: backendUrl, changeOrigin: true, ws: true, rewrite: stripBase,
  }]));
  return preview({
    configFile: false,
    root,
    base: '/',
    build: { outDir: 'dist' },
    preview: { host, port, strictPort: true, proxy, allowedHosts: publicHost ? [publicHost] : [] },
    plugins: [{
      name: 'scoped-client-preview',
      configurePreviewServer(server) {
        server.middlewares.use((request, response, next) => {
          const url = new URL(request.url ?? '/', 'http://localhost');
          url.pathname = stripBase(url.pathname);
          const apiRequest = routes.some(route => url.pathname === route || url.pathname.startsWith(`${route}/`));
          if (apiRequest) { next(); return; }
          request.url = `${url.pathname}${url.search}`;
          const documentRequest = request.method === 'GET' && (url.pathname === '/' || request.headers.accept?.includes('text/html'));
          if (!apiRequest && documentRequest) {
            response.setHeader('Content-Type', 'text/html; charset=utf-8');
            response.setHeader('Cache-Control', 'no-store');
            response.end(html);
            return;
          }
          next();
        });
      },
    }],
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: {
    port: { type: 'string', default: '8813' }, host: { type: 'string', default: '0.0.0.0' },
    'backend-url': { type: 'string', default: DEFAULT_BACKEND_URL.href }, 'base-path': { type: 'string', default: '' },
    'public-host': { type: 'string', default: '' },
  } });
  console.log('[INFO] Starting isolated CloudCLI client preview');
  await startClientPreview({ port: Number(values.port), host: values.host, backendUrl: values['backend-url'], basePath: values['base-path'], publicHost: values['public-host'] });
  console.log(`[INFO] Preview: http://127.0.0.1:${values.port}${values['base-path']}/`);
}
