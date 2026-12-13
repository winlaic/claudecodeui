import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import { previewHtml, startClientPreview } from '../client-preview.mjs';

test('scopes SPA assets without changing external URLs or the local SVG fragment base', () => {
  const source = '<html><head><link href="/logo.svg"><script type="module" src="./assets/main.js"></script><link href="https://example.test/font"></head><body></body></html>';
  const result = previewHtml(source, '/preview/');
  assert.ok(result.includes('href="/preview/logo.svg"'));
  assert.ok(result.includes('src="/preview/assets/main.js"'));
  assert.ok(result.includes('https://example.test/font'));
  assert.ok(result.includes('window.__ROUTER_BASENAME__="/preview"'));
  assert.ok(!result.includes('<base '));
});

test('previews do not register a service worker on the existing application origin', () => {
  const result = previewHtml('<head><script>navigator.serviceWorker.register("/sw.js")</script><script src="./assets/main.js"></script></head>', '');
  assert.ok(!result.includes('serviceWorker.register'));
  assert.ok(result.includes('src="/assets/main.js"'));
});

test('proxies HTTP and WebSocket paths with a retained or gateway-stripped prefix', { timeout: 15000 }, async t => {
  const backend = createServer((request, response) => response.end(request.url));
  const sockets = new WebSocketServer({ server: backend });
  sockets.on('connection', (socket, request) => socket.send(request.url));
  backend.listen(0, '127.0.0.1');
  await once(backend, 'listening');
  t.after(async () => {
    for (const socket of sockets.clients) socket.terminate();
    await new Promise(resolve => sockets.close(resolve));
    await new Promise(resolve => backend.close(resolve));
  });
  const preview = await startClientPreview({ host: '127.0.0.1', port: 0,
    backendUrl: `http://127.0.0.1:${backend.address().port}`, basePath: '/preview' });
  t.after(() => preview.close());
  const port = preview.httpServer.address().port;
  for (const prefix of ['', '/preview']) {
    const response = await fetch(`http://127.0.0.1:${port}${prefix}/api/echo?cursor=fixture`);
    assert.equal(await response.text(), '/api/echo?cursor=fixture');
    for (const path of ['/ws', '/shell']) {
      const socket = new WebSocket(`ws://127.0.0.1:${port}${prefix}${path}?token=fixture`, { handshakeTimeout: 3000 });
      try {
        const [message] = await once(socket, 'message');
        assert.equal(message.toString(), `${path}?token=fixture`);
      } finally { socket.terminate(); }
    }
  }
});
