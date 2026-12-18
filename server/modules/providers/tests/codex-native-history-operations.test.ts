import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import test from 'node:test';

import { initializeDatabase, closeConnection, sessionsDb, sessionStateDb } from '@/modules/database/index.js';
import { createNativeCodexFixture, waitForNative } from '@/modules/providers/tests/fixtures/codex-native.fixture.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexHistoryOperations } from '@/modules/providers/list/codex/codex-history-operations.provider.js';
import { codexRuntime } from '@/modules/providers/list/codex/codex-runtime.provider.js';
import { sessionHistoryOperationsService as service } from '@/modules/providers/services/session-history-operations.service.js';
import type { AnyRecord, ProviderRuntimeContext } from '@/shared/types.js';

test('real application operations: first-turn same-ID edit, versioned history and replacement receipt', { skip: process.env.CODEX_NATIVE_TEST !== '1', timeout: 120_000 }, async (t) => {
  const fixture = await createNativeCodexFixture();
  const previous = process.env.DATABASE_PATH;
  t.mock.method(codexAppServer, 'resolveCommand', () => fixture.launch);
  closeConnection();
  process.env.DATABASE_PATH = path.join(fixture.root, 'cloudcli-test.db');
  await initializeDatabase();
  t.after(async () => {
    closeConnection();
    if (previous === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = previous;
    await fixture.close();
  });
  let first = '';
  let nativeId = '';
  await fixture.run(async (rpc, connection) => {
    const start = await rpc.call('thread/start', { cwd: fixture.project, historyMode: 'paginated', sandbox: 'read-only', approvalPolicy: 'never' });
    nativeId = start.thread.id;
    sessionsDb.createAppSession('native-app-test', 'codex', fixture.project, 'Test');
    sessionsDb.repointSessionToProviderSession('native-app-test', { providerSessionId: nativeId, jsonlPath: start.thread.path! });
    const completed = new Set<string>();
    const stop = connection.onNotification((method, raw) => { if (method === 'turn/completed') completed.add((raw as AnyRecord).turn.id); });
    for (const marker of ['native-test-original', 'native-test-later']) {
      const turn = await rpc.call('turn/start', { threadId: nativeId, input: [{ type: 'text', text: marker, text_elements: [] }] });
      if (!first) first = turn.turn.id;
      await waitForNative(() => completed.has(turn.turn.id));
    }
    stop();
  });
  await fixture.restart();
  const preview = await service.preview('native-app-test', first);
  assert.equal(preview.removedTurns, 2);
  assert.equal(preview.restoredInput!.content, 'native-test-original');
  const operation = await service.execute({ operationId: randomUUID(), sessionId: 'native-app-test', targetTurnId: first, previewToken: preview.previewToken, historyVersion: preview.historyVersion, kind: 'edit-send', replacementInput: { content: 'native-test-edited' } });
  assert.equal(operation.status, 'applied');
  assert.equal(operation.historyVersion, 1);
  assert.equal(sessionsDb.getSessionById('native-app-test')!.provider_session_id, nativeId);
  const sending = service.beginSend('native-app-test', operation.operationId);
  const context: ProviderRuntimeContext = {
    historyVersion: sessionStateDb.get('native-app-test').historyVersion,
    resolveProviderSessionId: () => nativeId, resolveResumeModel: async () => 'gpt-5.5',
    getProviderModels: async () => ({ OPTIONS: [], DEFAULT: 'gpt-5.5' }), normalizeMessage: () => [], isProviderInstalled: async () => true,
  };
  const events: AnyRecord[] = [];
  await codexRuntime.run('native-test-edited', { sessionId: 'native-app-test', cwd: fixture.project, model: 'gpt-5.5', permissionMode: 'default', messageId: sending.sendClientId }, { send: (message: unknown) => { events.push(message as AnyRecord); } }, context);
  assert.deepEqual(fixture.inputs.at(-1)!.markers, ['native-test-edited']);
  assert.ok(events.some((event) => event.kind === 'text' && event.role === 'user' && event.historyVersion === 1));
  assert.equal((await service.settleSend('native-app-test', operation.operationId)).sendStatus, 'accepted');
  console.log('[INFO] Verified application journal, cold preview, first-turn ID preservation and native send receipt', { root: fixture.root });
});

test('native append during resume aborts before thread/revert', async (t) => {
  let resumed = false;
  const calls: string[] = [];
  const connection = { async call(method: string) {
    calls.push(method);
    if (method === 'thread/read') return { thread: { historyMode: 'paginated', status: { type: 'idle' } } };
    if (method === 'thread/turns/list') return { data: [{ id: resumed ? 'newer' : 'original' }], nextCursor: null };
    if (method === 'thread/resume') resumed = true;
    return { data: [], nextCursor: null };
  } };
  t.mock.method(codexAppServer, 'withConnection', async (run: (conn: typeof connection) => unknown) => run(connection));
  await assert.rejects(new CodexHistoryOperations().revert({ nativeSessionId: 'native', projectPath: '/tmp' },
    'original', () => assert.fail('unexpected submission'), ['original']), { code: 'HISTORY_VERSION_CHANGED' });
  assert.ok(resumed);
  assert.ok(!calls.includes('thread/revert'));
});
