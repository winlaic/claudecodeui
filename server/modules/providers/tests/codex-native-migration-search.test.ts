import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, sessionsDb, sessionMigrationOperationsDb, sessionStateDb } from '@/modules/database/index.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { sessionMigrationService } from '@/modules/providers/services/session-migration.service.js';
import { sessionSearchService } from '@/modules/providers/services/session-search.service.js';
import { createNativeCodexFixture, waitForNative } from '@/modules/providers/tests/fixtures/codex-native.fixture.js';

test('official migration preserves the thread and native occurrence search hydrates its exact turn', { skip: process.env.CODEX_NATIVE_TEST !== '1', timeout: 120_000 }, async (t) => {
  const fixture = await createNativeCodexFixture(); t.mock.method(codexAppServer, 'resolveCommand', () => fixture.launch);
  const previous = process.env.DATABASE_PATH; closeConnection(); process.env.DATABASE_PATH = path.join(fixture.root, 'app.db'); await initializeDatabase();
  t.after(async () => { await fixture.close(); closeConnection(); if (previous === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = previous; });
  let id = '';
  await fixture.run(async (rpc, connection) => {
    const { thread } = await rpc.call('thread/start', { cwd: fixture.project, historyMode: 'legacy', sandbox: 'read-only', approvalPolicy: 'never' }); id = thread.id;
    sessionsDb.createAppSession('migration-app', 'codex', fixture.project, 'Migration'); sessionsDb.repointSessionToProviderSession('migration-app', { providerSessionId: id, jsonlPath: thread.path! });
    let completed = false; const stop = connection.onNotification((method) => { if (method === 'turn/completed') completed = true; });
    await rpc.call('turn/start', { threadId: id, input: [{ type: 'text', text: 'native-test-search-migration', text_elements: [] }] }); await waitForNative(() => completed); stop();
  });
  await fixture.restart(); const preview = await sessionMigrationService.preview('migration-app'); assert.equal(preview.report.status, 'eligible');
  const operation = await sessionMigrationService.start('migration-app', randomUUID(), preview.historyVersion);
  await waitForNative(() => ['applied', 'failed', 'unknown'].includes(sessionMigrationOperationsDb.get(operation.operationId)?.operation.status ?? ''), 30_000);
  assert.equal(sessionMigrationOperationsDb.get(operation.operationId)!.operation.status, 'applied', JSON.stringify(sessionMigrationOperationsDb.get(operation.operationId)));
  assert.equal(sessionsDb.getSessionById('migration-app')!.provider_session_id, id); assert.equal(sessionStateDb.get('migration-app').historyVersion, 1);
  const matches = await sessionSearchService.search('migration-app', 'search-migration', 'messages'); assert.ok(matches.matches.length);
  const hit = matches.matches[0]; const turn = await sessionSearchService.readTurn('migration-app', hit.turnId, matches.historyVersion);
  assert.ok(turn.messages.some((message) => message.nativeItemId === hit.itemId));
  sessionStateDb.update('migration-app', { ...sessionStateDb.get('migration-app'), historyVersion: 2 });
  await assert.rejects(sessionSearchService.readTurn('migration-app', hit.turnId, matches.historyVersion), { code: 'HISTORY_VERSION_CHANGED' });
});
