import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, sessionsDb, sessionStateDb } from '@/modules/database/index.js';
import { createNativeCodexFixture, waitForNative } from '@/modules/providers/tests/fixtures/codex-native.fixture.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { codexSessionMetadata } from '@/modules/providers/list/codex/codex-session-metadata.provider.js';
import { sessionMetadataService as metadata } from '@/modules/providers/services/session-metadata.service.js';
import { sessionTitleService } from '@/modules/providers/services/session-title.service.js';
import { providerRuntimeService } from '@/modules/providers/services/provider-runtime.service.js';
import { sessionsService } from '@/modules/providers/services/sessions.service.js';
import { chatRunRegistry, runDetachedChatTurn } from '@/modules/websocket/index.js';
import type { AnyRecord } from '@/shared/index.js';

test('native gateway generates and saves a title while the first turn is still running', { skip: process.env.CODEX_NATIVE_TEST !== '1', timeout: 30_000 }, async (t) => {
  const fixture = await createNativeCodexFixture();
  t.mock.method(codexAppServer, 'resolveCommand', () => fixture.launch);
  const previous = process.env.DATABASE_PATH;
  closeConnection(); process.env.DATABASE_PATH = path.join(fixture.root, 'app.db');
  await initializeDatabase();
  const content = 'native-test-parallel-title-hold';
  const { sessionId } = sessionsService.createAppSession('codex', fixture.project, content);
  let settled = false;
  let accepted = 0;
  const running = runDetachedChatTurn({ sessionId, userId: null, content, options: { model: 'gpt-5.5', messageId: 'parallel-title-input', onTurnAccepted: () => { accepted++; } } }, { runtime: providerRuntimeService });
  void running.then(() => { settled = true; });
  t.after(async () => {
    await providerRuntimeService.abort('codex', sessionId); await running;
    await sessionTitleService.close(); await fixture.close(); chatRunRegistry.clearAll(); closeConnection();
    if (previous === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = previous;
  });

  await waitForNative(() => fixture.inputs.some((input) => input.marker === content));
  await waitForNative(() => sessionsDb.getSessionById(sessionId)?.custom_name === '原生会话测试', 5_000);

  assert.equal(settled, false, 'naming must not wait for the main response');
  assert.equal(accepted, 1, 'the existing native acceptance callback is preserved');
  assert.equal(chatRunRegistry.isProcessing(sessionId), true);
  assert.equal((await metadata.read(sessionId))!.active, true);
  assert.equal((await metadata.read(sessionId))!.title, '原生会话测试');
  assert.equal(fixture.inputs.filter((input) => input.titleRequest).length, 1);
});

test('real native metadata, isolated titles, settings, archive and legacy local provenance', { skip: process.env.CODEX_NATIVE_TEST !== '1', timeout: 120_000 }, async (t) => {
  const fixture = await createNativeCodexFixture();
  t.mock.method(codexAppServer, 'resolveCommand', () => fixture.launch);
  const previous = process.env.DATABASE_PATH;
  closeConnection(); process.env.DATABASE_PATH = path.join(fixture.root, 'app.db');
  await initializeDatabase();
  t.after(async () => {
    await sessionTitleService.close(); await fixture.close(); closeConnection();
    if (previous === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = previous;
  });
  let nativeId = '';
  await fixture.run(async (rpc, connection) => {
    codexSessionMetadata.observe(connection);
    const { thread } = await rpc.call('thread/start', { cwd: fixture.project, historyMode: 'paginated', sandbox: 'read-only', approvalPolicy: 'never' });
    nativeId = thread.id;
    sessionsDb.createAppSession('metadata-app', 'codex', fixture.project, 'first fallback');
    sessionsDb.repointSessionToProviderSession('metadata-app', { providerSessionId: nativeId, jsonlPath: thread.path! });
    const complete = new Set<string>();
    const stop = connection.onNotification((method, raw) => { if (method === 'turn/completed') complete.add((raw as AnyRecord).turn.id); });
    const turn = await rpc.call('turn/start', { threadId: nativeId, input: [{ type: 'text', text: 'native-test-first', text_elements: [] }] });
    await waitForNative(() => complete.has(turn.turn.id)); stop();
  });
  sessionsDb.updateSessionIsArchived('metadata-app', true);
  assert.equal((await metadata.read('metadata-app'))!.archived, false);
  assert.equal(sessionsDb.getSessionById('metadata-app')!.isArchived, 1, 'unknown old local archive must remain intact');
  await metadata.archive('metadata-app', false);
  assert.equal(sessionsDb.getSessionById('metadata-app')!.isArchived, 0);
  sessionStateDb.update('metadata-app', { historyVersion: 0, nativeTitle: null, titleSource: 'fallback', nativeArchiveSynced: true, titleInput: 'Describe our new native session adapter' });
  sessionTitleService.start('metadata-app', 'a later prompt must not replace the original title input', null);
  await waitForNative(() => sessionsDb.getSessionById('metadata-app')?.custom_name === '原生会话测试', 45_000);
  const title = fixture.inputs.find((input) => input.titleRequest);
  assert.ok(title, 'title uses an independent structured model request');
  assert.deepEqual(title.tools, ['apply_patch'], '0.172.0 registers the model patch tool even with native title isolation controls');
  assert.equal((await metadata.read('metadata-app'))!.title, '原生会话测试');
  await metadata.rename('metadata-app', '人工名称');
  assert.equal(sessionStateDb.get('metadata-app').titleSource, 'manual');
  const updated = await metadata.updateSettings('metadata-app', { effort: 'high', serviceTier: 'flex', mode: 'plan' });
  assert.equal(updated.settings.mode, 'plan');
  assert.equal(updated.settings.serviceTier, 'flex');
  assert.equal(updated.settings.effort, 'high');
  await metadata.archive('metadata-app', true);
  assert.equal((await metadata.read('metadata-app'))!.archived, true);
  await metadata.archive('metadata-app', false);
  assert.equal((await metadata.read('metadata-app'))!.archived, false);
  assert.equal(await metadata.deleteNative('metadata-app'), true);
  console.log('[INFO] Verified isolated structured titles, manual provenance and native session settings', { root: fixture.root });
});

test('real Codex keeps active permissions frozen through future edits and restores them after reconnect', { skip: process.env.CODEX_NATIVE_TEST !== '1', timeout: 60_000 }, async t => {
  const fixture = await createNativeCodexFixture();
  t.mock.method(codexAppServer, 'resolveCommand', () => fixture.launch);
  t.after(() => fixture.close());
  let reference = { nativeSessionId: '', projectPath: fixture.project };
  let firstTurn = '';
  await fixture.run(async (rpc, connection) => {
    codexSessionMetadata.observe(connection);
    const { thread } = await rpc.call('thread/start', { cwd: fixture.project, historyMode: 'paginated', permissions: ':workspace', approvalPolicy: 'on-request' });
    reference = { ...reference, nativeSessionId: thread.id };
    firstTurn = (await rpc.call('turn/start', { threadId: thread.id, input: [{ type: 'text', text: 'native-test-permissions-hold', text_elements: [] }] })).turn.id;
    await waitForNative(() => fixture.inputs.some(input => input.marker === 'native-test-permissions-hold'));
    codexSessionMetadata.rememberResume(connection, await rpc.call('thread/resume', { threadId: thread.id, excludeTurns: true }));
  });
  await codexSessionMetadata.updateSettings(reference, { permissions: ':danger-full-access', approvalPolicy: 'never' });
  let native = await codexSessionMetadata.read(reference);
  assert.equal(native.lastTurn?.id, firstTurn);
  assert.equal(native.lastTurn?.settings.approvalPolicy, 'on-request');
  assert.equal(native.settings.approvalPolicy, 'never');
  await fixture.restart();
  native = await codexSessionMetadata.read(reference);
  assert.equal(native.lastTurn?.id, firstTurn);
  assert.equal(native.lastTurn?.settings.approvalPolicy, 'on-request');
  assert.equal(native.settings.approvalPolicy, 'never');
  await fixture.run(async (rpc, connection) => {
    codexSessionMetadata.rememberResume(connection, await rpc.call('thread/resume', { threadId: reference.nativeSessionId, excludeTurns: true }));
    const completed = new Set<string>();
    const stop = connection.onNotification((method, raw) => { if (method === 'turn/completed') completed.add((raw as AnyRecord).turn.id); });
    const next = await rpc.call('turn/start', { threadId: reference.nativeSessionId, input: [{ type: 'text', text: 'native-test-permissions-next', text_elements: [] }] });
    await waitForNative(() => completed.has(next.turn.id));
    stop();
    native = await codexSessionMetadata.read(reference);
    assert.equal(native.lastTurn?.id, next.turn.id);
    assert.equal(native.lastTurn?.settings.approvalPolicy, 'never');
  });
});
