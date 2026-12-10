import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { randomUUID } from 'node:crypto';

import { closeConnection, initializeDatabase, sessionsDb } from '@/modules/database/index.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { sessionNativeLifecycleService } from '@/modules/providers/services/session-native-lifecycle.service.js';
import { sessionForkOperationsService } from '@/modules/providers/services/session-fork-operations.service.js';
import { createNativeCodexFixture, waitForNative } from '@/modules/providers/tests/fixtures/codex-native.fixture.js';

test('native collection deletion preserves app ownership on dependency rejection and deletes every cleared context after leaf removal', { skip: process.env.CODEX_NATIVE_TEST !== '1', timeout: 120_000 }, async (t) => {
  const fixture = await createNativeCodexFixture(); t.mock.method(codexAppServer, 'resolveCommand', () => fixture.launch);
  const previous = process.env.DATABASE_PATH; closeConnection(); process.env.DATABASE_PATH = path.join(fixture.root, 'app.db'); await initializeDatabase();
  t.after(async () => { await fixture.close(); closeConnection(); if (previous === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = previous; });
  const createThread = () => fixture.run(async (rpc, connection) => {
    const { thread } = await rpc.call('thread/start', { cwd: fixture.project, historyMode: 'paginated', sandbox: 'read-only', approvalPolicy: 'never' });
    let done = false; const stop = connection.onNotification((method, raw) => { if (method === 'turn/completed' && (raw as { threadId: string }).threadId === thread.id) done = true; });
    try { await rpc.call('turn/start', { threadId: thread.id, input: [{ type: 'text', text: 'native-test-context', text_elements: [] }] }); await waitForNative(() => done); }
    finally { stop(); }
    return (await rpc.call('thread/read', { threadId: thread.id })).thread;
  });
  const first = await createThread();
  sessionsDb.createAppSession('collection', 'codex', fixture.project, 'Collection'); sessionsDb.repointSessionToProviderSession('collection', { providerSessionId: first.id, jsonlPath: first.path! });
  const fork = await sessionForkOperationsService.execute('collection', { operationId: randomUUID() });
  assert.equal(fork.status, 'applied');
  await assert.rejects(sessionNativeLifecycleService.deleteCollection('collection', true));
  assert.ok(sessionsDb.getSessionById('collection'), 'native rejection retains the application conversation');
  await sessionNativeLifecycleService.deleteCollection(fork.forkSessionId, true);
  await sessionNativeLifecycleService.clearContext('collection');
  assert.equal(sessionsDb.getClearedContextSegments('collection')[0].providerSessionId, first.id);
  const next = await createThread();
  sessionsDb.repointSessionToProviderSession('collection', { providerSessionId: next.id, jsonlPath: next.path! });
  assert.equal(await sessionNativeLifecycleService.deleteCollection('collection', true), true);
  assert.equal(sessionsDb.getSessionById('collection'), null);
  await fixture.run(async (rpc) => {
    const result = await rpc.call('thread/list', { includedThreadIds: [first.id, next.id], limit: 10 });
    assert.equal(result.data.length, 0, 'old context and current context are both deleted');
  });
});
