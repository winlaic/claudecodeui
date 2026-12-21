import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import path from 'node:path';
import test from 'node:test';
import type { AddressInfo } from 'node:net';

import express from 'express';

import { createApplicationPrefixMiddleware, createWebAppRouter } from '@/modules/web-app/index.js';

const HTML = '<html><head><link href="./assets/main.css"></head><body><script src="./assets/main.js"></script></body></html>';

async function withWebApp(prefix: string, run: (url: string) => Promise<void>) {
  const root = await fs.mkdtemp(path.resolve('tmp/web-app-test-'));
  await fs.mkdir(path.join(root, 'dist', 'assets'), { recursive: true });
  await fs.mkdir(path.join(root, 'public'));
  await fs.writeFile(path.join(root, 'dist', 'index.html'), HTML);
  await fs.writeFile(path.join(root, 'dist', 'assets', 'main.js'), 'console.log("asset");');
  const largeAsset = `const payload="${'mobile-bandwidth-audit-'.repeat(256)}";`;
  await fs.writeFile(path.join(root, 'dist', 'assets', 'large.js'), largeAsset);
  await fs.writeFile(path.join(root, 'dist', 'assets', 'large.js.br'), brotliCompressSync(largeAsset));
  await fs.writeFile(path.join(root, 'dist', 'assets', 'large.js.gz'), gzipSync(largeAsset));
  await fs.writeFile(path.join(root, 'public', 'api-docs.html'), HTML);
  await fs.writeFile(path.join(root, 'public', 'manifest.json'), JSON.stringify({ start_url: '/', scope: '/', icons: [{ src: '/icons/app.png' }] }));
  const app = express();
  app.use(createApplicationPrefixMiddleware(prefix));
  app.get('/api/query', (request, response) => { response.json(request.query); });
  app.use(createWebAppRouter({ applicationRoot: root, prefix, developmentUrl: () => 'http://localhost:5173' }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await fs.rm(root, { recursive: true, force: true });
  }
}

test('static assets select a build-generated compression format and preserve range requests', async () => {
  const largeAsset = `const payload="${'mobile-bandwidth-audit-'.repeat(256)}";`;
  await withWebApp('', async url => {
    const brotli = await fetch(`${url}/assets/large.js`, { headers: { 'Accept-Encoding': 'br' } });
    assert.equal(brotli.headers.get('content-encoding'), 'br');
    assert.equal(await brotli.text(), largeAsset);
    assert.match(brotli.headers.get('vary') ?? '', /Accept-Encoding/i);
    const gzipResponse = await fetch(`${url}/assets/large.js`, { headers: { 'Accept-Encoding': 'br;q=0, gzip' } });
    assert.equal(gzipResponse.headers.get('content-encoding'), 'gzip');
    assert.equal(await gzipResponse.text(), largeAsset);
    const range = await fetch(`${url}/assets/large.js`, { headers: { Range: 'bytes=0-4' } });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get('content-encoding'), null);
    assert.equal(await range.text(), largeAsset.slice(0, 5));
  });
});

for (const prefix of ['/cloudcli', '/apps/chat', '/api', '/assets']) test(`direct and gateway-stripped requests share one deployment at ${prefix}`, async () => {
  await withWebApp(prefix, async url => {
    for (const transportPrefix of [prefix, '']) {
      const response = await fetch(`${url}${transportPrefix}/session/abc`, { headers: { 'X-Original-URI': `${prefix}/session/abc` } });
      assert.equal(response.status, 200);
      assert.match(response.headers.get('cache-control') ?? '', /no-store/);
      const html = await response.text();
      assert.ok(html.includes(`window.__ROUTER_BASENAME__=${JSON.stringify(prefix)}`));
      assert.ok(html.includes(`src="${prefix}/assets/main.js"`));
      const asset = await fetch(`${url}${transportPrefix}/assets/main.js`, { headers: { 'X-Original-URI': `${prefix}/assets/main.js` } });
      assert.equal(await asset.text(), 'console.log("asset");');
      const query = await fetch(`${url}${transportPrefix}/api/query?value=a%2Fb`, { headers: { 'X-Original-URI': `${prefix}/api/query?value=a%2Fb` } });
      assert.deepEqual(await query.json(), { value: 'a/b' });
      const manifest = await (await fetch(`${url}${transportPrefix}/manifest.json`)).json() as Record<string, unknown>;
      assert.equal(manifest.start_url, `${prefix}/`);
      assert.equal(manifest.scope, `${prefix}/`);
      assert.equal(manifest.id, `${prefix}/`);
      assert.deepEqual(manifest.icons, [{ src: `${prefix}/icons/app.png` }]);
      const docs = await (await fetch(`${url}${transportPrefix}/api-docs.html`)).text();
      assert.ok(docs.includes(`window.__ROUTER_BASENAME__=${JSON.stringify(prefix)}`));
      assert.equal((await fetch(`${url}${transportPrefix}/assets/missing.js`)).status, 404);
    }
  });
});

test('root deployment anchors deep-route assets and preserves the unconfigured manifest', async () => {
  await withWebApp('', async url => {
    for (const route of ['/', '/session/abc']) {
      const html = await (await fetch(`${url}${route}`)).text();
      assert.match(html, /src="\/assets\/main.js"/);
      assert.match(html, /href="\/assets\/main.css"/);
      assert.ok(!html.includes('__ROUTER_BASENAME__'));
    }
    assert.deepEqual(await (await fetch(`${url}/manifest.json`)).json(), { start_url: '/', scope: '/', icons: [{ src: '/icons/app.png' }] });
    assert.equal((await fetch(`${url}/assets/missing.js`)).status, 404);
  });
});
