import assert from 'node:assert/strict';
import test from 'node:test';

import { normalizeApplicationPrefix, stripApplicationPrefix, withApplicationPrefix } from '@/modules/deployment/index.js';

test('root, nested and Unicode deployment paths have a canonical public prefix', () => {
  for (const value of [undefined, null, '', '/']) assert.equal(normalizeApplicationPrefix(value), '');
  assert.equal(normalizeApplicationPrefix('/apps/cloudcli/'), '/apps/cloudcli');
  assert.equal(normalizeApplicationPrefix('/中文/'), '/%E4%B8%AD%E6%96%87');
});

test('invalid deployment configuration is rejected before it can become a route or inline script', () => {
  for (const value of ['cloudcli', '//host/path', '///', '/a//b', '/a/../b', '/a/%2e%2e/b', '/a?x=1', '/a#x', '/a\\b', '/a%2fb', '/a%00b', '/a%']) {
    assert.throws(() => normalizeApplicationPrefix(value), /absolute URL path/);
  }
});

test('a gateway removes one full prefix and preserves transport queries and already-stripped routes', () => {
  const prefix = '/apps/chat';
  assert.equal(stripApplicationPrefix('/apps/chat/ws?token=a%2Fb', prefix), '/ws?token=a%2Fb');
  assert.equal(stripApplicationPrefix('/apps/chat?x=1', prefix), '/?x=1');
  assert.equal(stripApplicationPrefix('/apps/chat', prefix), '/');
  assert.equal(stripApplicationPrefix('/api/projects', prefix), '/api/projects');
  assert.equal(stripApplicationPrefix('/apps/chatty/api', prefix), '/apps/chatty/api');
  assert.equal(stripApplicationPrefix('/apps/chat/apps/chat/api', prefix), '/apps/chat/api');
  assert.equal(stripApplicationPrefix('/ws?token=a', ''), '/ws?token=a');
  assert.equal(stripApplicationPrefix('/api/query?value=current', '/api', '/api/api/query?value=original'), '/api/query?value=current');
  assert.equal(stripApplicationPrefix('/api/api/query', '/api', '/api/api/query'), '/api/query');
  assert.equal(stripApplicationPrefix('/assets/main.js', '/assets', 'https://external.test/assets/assets/main.js'), '/assets/main.js');
  assert.equal(stripApplicationPrefix('/apps/chat/ws', prefix, 'http://['), '/ws');
});

test('public paths preserve logical namespaces without rewriting remote resources', () => {
  assert.equal(withApplicationPrefix('/assets/main.js', '/chat'), '/chat/assets/main.js');
  assert.equal(withApplicationPrefix('/chat?x=1', '/chat'), '/chat/chat?x=1');
  assert.equal(withApplicationPrefix('/assets/main.js', '/assets'), '/assets/assets/main.js');
  assert.equal(withApplicationPrefix('//cdn.test/a.js', '/chat'), '//cdn.test/a.js');
  assert.equal(withApplicationPrefix('https://cdn.test/a.js', '/chat'), 'https://cdn.test/a.js');
});

