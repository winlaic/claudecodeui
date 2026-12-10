import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, sessionsDb, sessionNativeRunOperationsDb } from '@/modules/database/index.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { sessionNativeRunsService } from '@/modules/providers/services/session-native-runs.service.js';
import { sessionReviewSessionsService } from '@/modules/providers/services/session-review-sessions.service.js';
import { sessionForkOperationsService } from '@/modules/providers/services/session-fork-operations.service.js';
import { createNativeCodexFixture, waitForNative } from '@/modules/providers/tests/fixtures/codex-native.fixture.js';
import { chatRunRegistry } from '@/modules/websocket/index.js';

test('native compaction, inline review and independent review retain their actual thread and turn outcomes', { skip: process.env.CODEX_NATIVE_TEST !== '1', timeout: 120_000 }, async (t) => {
  const fixture = await createNativeCodexFixture(); t.mock.method(codexAppServer, 'resolveCommand', () => fixture.launch);
  const previous = process.env.DATABASE_PATH; closeConnection(); process.env.DATABASE_PATH = path.join(fixture.root, 'app.db'); await initializeDatabase();
  t.after(async () => { await fixture.close(); chatRunRegistry.clearAll(); closeConnection(); if (previous === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = previous; });
  let nativeId = '';
  await fixture.run(async (rpc, connection) => {
    const { thread } = await rpc.call('thread/start', { cwd: fixture.project, historyMode: 'paginated', sandbox: 'read-only', approvalPolicy: 'never' }); nativeId = thread.id;
    sessionsDb.createAppSession('model-operations', 'codex', fixture.project, 'Source'); sessionsDb.repointSessionToProviderSession('model-operations', { providerSessionId: thread.id, jsonlPath: thread.path! });
    let done = false; const stop = connection.onNotification((method) => { if (method === 'turn/completed') done = true; });
    await rpc.call('turn/start', { threadId: thread.id, input: [{ type: 'text', text: 'native-test-source-only', text_elements: [] }] }); await waitForNative(() => done); stop();
  });
  const compact = await sessionNativeRunsService.start('model-operations', randomUUID(), { kind: 'compact' }, 0, null);
  await waitForNative(() => sessionNativeRunOperationsDb.get(compact.operationId)?.operation.status === 'completed', 30_000);
  assert.ok(sessionNativeRunOperationsDb.get(compact.operationId)!.operation.turnId);
  const compactionEvents = chatRunRegistry.getRun('model-operations')!.events.filter((event) => event.compact);
  assert.deepEqual(compactionEvents.map((event) => event.compact!.phase), ['running', 'done']);
  assert.ok(compactionEvents.every((event) => event.kind === 'text' && event.role === 'assistant'), 'live compaction must enter the transcript message store');
  assert.equal(compactionEvents[0].nativeItemId, compactionEvents[1].nativeItemId);
  const review = await sessionNativeRunsService.start('model-operations', randomUUID(), { kind: 'review', target: { type: 'custom', instructions: 'Inspect the project and return a short review.' } }, 0, null);
  await waitForNative(() => ['completed', 'failed'].includes(sessionNativeRunOperationsDb.get(review.operationId)?.operation.status ?? ''), 30_000);
  assert.equal(sessionNativeRunOperationsDb.get(review.operationId)!.operation.status, 'completed', JSON.stringify(sessionNativeRunOperationsDb.get(review.operationId)));
  const separate = await sessionReviewSessionsService.start('model-operations', randomUUID(), { type: 'custom', instructions: 'Return a short independent review.' }, 0, 1);
  assert.notEqual(separate.sessionId, 'model-operations');
  await waitForNative(() => ['completed', 'failed'].includes(sessionNativeRunOperationsDb.get(separate.operationId)?.operation.status ?? ''), 30_000);
  assert.equal(sessionNativeRunOperationsDb.get(separate.operationId)!.operation.status, 'completed', JSON.stringify(sessionNativeRunOperationsDb.get(separate.operationId)));
  const child = sessionsDb.getSessionById(separate.sessionId)!; assert.notEqual(child.provider_session_id, nativeId);
  await fixture.run(async (rpc) => {
    const items = await rpc.call('thread/items/list', { threadId: child.provider_session_id!, limit: 100 });
    assert.equal(items.data.some((entry) => entry.item.type === 'userMessage' && JSON.stringify(entry.item.content).includes('native-test-source-only')), false);
    assert.equal((await rpc.call('thread/read', { threadId: child.provider_session_id! })).thread.cwd, fixture.project);
  });
  const fork = await sessionForkOperationsService.execute('model-operations', { operationId: randomUUID(), title: 'Native fork' });
  assert.equal(fork.status, 'applied'); assert.equal(fork.needsReconciliation, undefined);
  const forkNativeId = sessionsDb.getSessionById(fork.forkSessionId)!.provider_session_id!;
  assert.notEqual(forkNativeId, nativeId);
  await fixture.run(async (rpc) => {
    const sourceTurns = (await rpc.call('thread/turns/list', { threadId: nativeId, sortDirection: 'asc', limit: 100, itemsView: 'notLoaded' })).data.map((turn) => turn.id);
    const forkTurns = (await rpc.call('thread/turns/list', { threadId: forkNativeId, sortDirection: 'asc', limit: 100, itemsView: 'notLoaded' })).data.map((turn) => turn.id);
    assert.deepEqual([...forkTurns].sort(), [...sourceTurns].sort(), 'full fork keeps every inspected turn without introducing extra turns');
  });
});
