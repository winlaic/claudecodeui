import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { randomUUID } from 'node:crypto';

import { closeConnection, initializeDatabase, sessionsDb, sessionQueueOperationsDb } from '@/modules/database/index.js';
import { createNativeCodexFixture, waitForNative } from '@/modules/providers/tests/fixtures/codex-native.fixture.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { codexRuntime } from '@/modules/providers/list/codex/codex-runtime.provider.js';
import { sessionQueueService } from '@/modules/providers/services/session-queue.service.js';
import { sessionMetadataService } from '@/modules/providers/services/session-metadata.service.js';
import { codexSessionActivities } from '@/modules/providers/list/codex/codex-session-activities.provider.js';
import { chatRunRegistry } from '@/modules/websocket/index.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import { sessionQueueRunsService } from '@/modules/providers/services/session-queue-runs.service.js';
import type { AnyRecord, ProviderRuntimeContext } from '@/shared/index.js';

import type { ThreadItemsListResponse } from '../../../../vendor/codex-app-server-protocol/v2/ThreadItemsListResponse.js';

test('native queue runtime consumes the persisted input without overriding Plan or permission settings', { skip: process.env.CODEX_NATIVE_TEST !== '1', timeout: 120_000 }, async (t) => {
  const fixture = await createNativeCodexFixture({ backgroundCommand: true });
  t.mock.method(codexAppServer, 'resolveCommand', () => fixture.launch);
  const previous = process.env.DATABASE_PATH;
  closeConnection(); process.env.DATABASE_PATH = path.join(fixture.root, 'app.db');
  await initializeDatabase();
  t.after(async () => { await fixture.close(); closeConnection(); if (previous === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = previous; });
  let nativeId = '';
  await fixture.run(async (rpc, connection) => {
    const { thread } = await rpc.call('thread/start', { cwd: fixture.project, historyMode: 'paginated', sandbox: 'read-only', approvalPolicy: 'never' });
    nativeId = thread.id;
    sessionsDb.createAppSession('queue-app', 'codex', fixture.project, 'Queue');
    sessionsDb.repointSessionToProviderSession('queue-app', { providerSessionId: thread.id, jsonlPath: thread.path! });
    let completed = false;
    const stop = connection.onNotification((method) => { if (method === 'turn/completed') completed = true; });
    await rpc.call('turn/start', { threadId: thread.id, input: [{ type: 'text', text: 'native-test-before-queue', text_elements: [] }] });
    await waitForNative(() => completed); stop();
  });
  await fixture.run(async (rpc, connection) => {
    let completed = false;
    const stop = connection.onNotification((method) => { if (method === 'turn/completed') completed = true; });
    const held = await rpc.call('turn/start', { threadId: nativeId, input: [{ type: 'text', text: 'native-test-queue-hold', text_elements: [] }] });
    await waitForNative(() => fixture.inputs.some((input) => input.marker === 'native-test-queue-hold'));
    await rpc.call('turn/interrupt', { threadId: nativeId, turnId: held.turn.id });
    await waitForNative(() => completed); stop();
  });
  await sessionMetadataService.updateSettings('queue-app', { effort: 'high', mode: 'plan' });
  const operation = await sessionQueueService.execute({ sessionId: 'queue-app', operationId: randomUUID(), kind: 'add', clientId: randomUUID(), input: { content: 'native-test-queued-runtime' } });
  assert.equal(operation.status, 'applied');
  await fixture.restart();
  const queued = (await sessionQueueService.list('queue-app')).queuedInputs[0];
  const start = await sessionQueueService.prepareStart('queue-app', randomUUID(), queued.id);
  const context: ProviderRuntimeContext = { historyVersion: 0, resolveProviderSessionId: () => nativeId, resolveResumeModel: async () => 'gpt-5.5',
    getProviderModels: async () => ({ OPTIONS: [], DEFAULT: 'gpt-5.5' }), normalizeMessage: () => [], isProviderInstalled: async () => true };
  const events: AnyRecord[] = [];
  await codexRuntime.runSessionOperation({ kind: 'queue', queuedInputId: queued.id }, { sessionId: 'queue-app', permissionMode: 'bypassPermissions', messageId: queued.clientId,
    onInputSubmitted: (receipt: Parameters<typeof sessionQueueService.recordStartReceipt>[1]) => sessionQueueService.recordStartReceipt(start, receipt),
  }, { send: (event) => events.push(event as AnyRecord) }, context);
  assert.ok(events.some((event) => event.kind === 'complete' && event.exitCode === 0), JSON.stringify(events));
  assert.deepEqual((await sessionQueueService.list('queue-app')).queuedInputs, []);
  assert.equal((await sessionQueueService.settleStart(start.operationId)).status, 'applied');
  const native = await sessionMetadataService.read('queue-app');
  assert.equal(native!.settings.mode, 'plan');
  assert.equal(native!.settings.effort, 'high');
  assert.equal(native!.settings.approvalPolicy, 'never');
  assert.equal(fixture.inputs.at(-1)!.markers.at(-1), 'native-test-queued-runtime');
  const autonomous = await sessionQueueService.execute({ sessionId: 'queue-app', operationId: randomUUID(), kind: 'add', clientId: randomUUID(), input: { content: 'native-test-autonomous-hold' } });
  assert.equal(autonomous.status, 'applied');
  await waitForNative(() => fixture.inputs.some((input) => input.marker === 'native-test-autonomous-hold') && chatRunRegistry.isProcessing('queue-app'));
  assert.ok(codexRuntime.getActiveTurnId('queue-app'), 'an autonomous queue turn is addressable without a foreground runtime');
  assert.equal(await codexRuntime.abort('queue-app'), true);
  await waitForNative(() => !chatRunRegistry.isProcessing('queue-app'));
  assert.equal(fixture.inputs.filter((input) => input.marker === 'native-test-autonomous-hold').length, 1);
  await sessionMetadataService.updateSettings('queue-app', { mode: 'default', permissions: ':read-only' });
  await codexRuntime.run('native-test-background', { sessionId: 'queue-app', cwd: fixture.project, messageId: randomUUID() }, { send: (event) => events.push(event as AnyRecord) }, { ...context, applyPermissionMode: false });
  const reference = { nativeSessionId: nativeId, projectPath: fixture.project };
  const activities = await codexSessionActivities.read(reference);
  const terminal = activities.find((activity) => activity.kind === 'terminal');
  assert.ok(terminal, 'the native background process survives foreground completion');
  assert.ok(codexRuntime.listBackgroundWork().some((entry) => entry.sessionId === 'queue-app'));
  assert.equal(await codexSessionActivities.stop(reference, terminal.id), true);
  assert.deepEqual(await codexSessionActivities.read(reference), []);
  await fixture.restart();
  const head = await sessionQueueService.execute({ sessionId: 'queue-app', operationId: randomUUID(), kind: 'add', clientId: randomUUID(), input: { content: 'native-test-auto-head-hold' } });
  const tail = await sessionQueueService.execute({ sessionId: 'queue-app', operationId: randomUUID(), kind: 'add', clientId: randomUUID(), input: { content: 'native-test-explicit-tail' } });
  await fixture.restart();
  const previousHeadRequests = fixture.inputs.filter((input) => input.marker === 'native-test-auto-head-hold').length;
  const originalCall = CodexProtocolClient.prototype.call;
  t.mock.method(CodexProtocolClient.prototype, 'call', async function (this: CodexProtocolClient, ...args: Parameters<typeof originalCall>) {
    if (args[0] === 'thread/queue/start' && 'queuedSubmissionId' in args[1]! && args[1].queuedSubmissionId === tail.queuedInputId) {
      // A competing native actor starts the head before this explicit tail request reaches the engine.
      try { await originalCall.call(this, 'thread/queue/start', { threadId: nativeId, queuedSubmissionId: head.queuedInputId }); }
      catch (error) {
        // Queue consumption precedes persisted user items. Wait for the real model input before checking its receipt.
        await waitForNative(() => fixture.inputs.filter((input) => input.marker === 'native-test-auto-head-hold').length > previousHeadRequests);
        const page = await originalCall.call(this, 'thread/items/list', { threadId: nativeId, limit: 100, sortDirection: 'desc' }) as ThreadItemsListResponse;
        if (!page.data.some((entry) => entry.item.type === 'userMessage' && entry.item.clientId === head.clientId)) throw error;
      }
      await waitForNative(() => fixture.inputs.some((input) => input.marker === 'native-test-auto-head-hold'));
    }
    return originalCall.call(this, ...args);
  });
  const racing = await sessionQueueRunsService.start('queue-app', randomUUID(), tail.queuedInputId!, null);
  await waitForNative(() => sessionQueueOperationsDb.get(racing.operationId)?.operation.status === 'failed', 25_000);
  assert.equal(chatRunRegistry.isProcessing('queue-app'), true, 'a rejected explicit tail start must not complete the autonomous head turn');
  assert.equal(await codexRuntime.abort('queue-app'), true);
  await waitForNative(() => !chatRunRegistry.isProcessing('queue-app'));
  console.log('[NativeQueueTest] Verified cold queue consumption and preserved future-turn settings', { root: fixture.root });
});
