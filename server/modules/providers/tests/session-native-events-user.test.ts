import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { chatRunRegistry } from '@/modules/websocket/index.js';
import { createNativeSessionWriter } from '@/modules/providers/services/session-native-events.service.js';

afterEach(() => chatRunRegistry.clearAll());

test('a persistent native observer exposes the current forwarding run owner for notifications', () => {
  const writer = createNativeSessionWriter('observed-session', null);
  assert.equal(writer.userId, null);
  const start = (userId: number) => chatRunRegistry.startRun({ appSessionId: 'observed-session', provider: 'codex', providerSessionId: 'native', userId, connection: null })!;
  const first = start(42);
  assert.equal(writer.userId, 42);
  first.writer.sendComplete({ exitCode: 0 });
  start(43);
  assert.equal(writer.userId, 43);
});

test('an explicitly owned native observer preserves its initiating user', () => {
  const writer = createNativeSessionWriter('explicit-session', 7);
  chatRunRegistry.startRun({ appSessionId: 'explicit-session', provider: 'codex', providerSessionId: 'native', userId: 8, connection: null });
  assert.equal(writer.userId, 7);
});
