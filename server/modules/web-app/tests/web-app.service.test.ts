import assert from 'node:assert/strict';
import test from 'node:test';

import { scopeApplicationHtml } from '@/modules/web-app/web-app.service.js';

test('runtime HTML scopes relative and root assets while preserving external URLs and SVG fragments', () => {
  const html = '<html><head><link href="./assets/main.css"><link href="//cdn.test/a.css"></head><body><script src="/assets/main.js"></script><img src="/logo.svg"><svg><use href="#icon"/></svg></body></html>';
  const scoped = scopeApplicationHtml(html, '/apps/chat');
  assert.match(scoped, /window\.__ROUTER_BASENAME__="\/apps\/chat"/);
  assert.match(scoped, /href="\/apps\/chat\/assets\/main.css"/);
  assert.match(scoped, /src="\/apps\/chat\/assets\/main.js"/);
  assert.match(scoped, /src="\/apps\/chat\/logo.svg"/);
  assert.match(scoped, /href="\/\/cdn.test\/a.css"/);
  assert.match(scoped, /href="#icon"/);
  assert.ok(!scoped.includes('<base'));
  const legacyRootHtml = '<head><script src="/assets/main.js"></script></head>';
  assert.equal(scopeApplicationHtml(legacyRootHtml, ''), legacyRootHtml);
  assert.match(scopeApplicationHtml(html, ''), /src="\/assets\/main.js"/);
});
