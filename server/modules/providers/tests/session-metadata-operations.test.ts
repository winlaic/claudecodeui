import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, sessionsDb, sessionMetadataOperationsDb } from '@/modules/database/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { providerRuntimeService } from '@/modules/providers/services/provider-runtime.service.js';
import { sessionMetadataOperationsService as service } from '@/modules/providers/services/session-metadata-operations.service.js';
import { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';
import type { ProviderSessionMetadata, ProviderSubmissionReceipt } from '@/shared/index.js';

test('metadata receipts block late writes, recover actual settings and roll back incomplete mirror transactions', async (t) => {
  await mkdir('tmp/runtime', { recursive: true });
  const root = await mkdtemp(path.resolve('tmp/runtime/metadata-operations-'));
  const previous = process.env.DATABASE_PATH;
  closeConnection(); process.env.DATABASE_PATH = path.join(root, 'app.db'); await initializeDatabase();
  sessionsDb.createAppSession('metadata-coordinator', 'codex', root, 'Original local title');
  sessionsDb.assignProviderSessionId('metadata-coordinator', 'native-metadata');
  const native: ProviderSessionMetadata = { nativeSessionId: 'native-metadata', title: 'Original native title', path: path.join(root, 'native.jsonl'), historyMode: 'paginated',
    archived: false, active: false, modelProvider: 'fixture', settingsKnown: true, settings: { model: 'old-model', effort: 'high', mode: 'default' } };
  const provider = providerRegistry.resolveProvider('codex');
  let outcome = 'pending';
  let writes = 0;
  t.mock.method(provider.sessionMetadata!, 'exists', async () => true);
  t.mock.method(provider.sessionMetadata!, 'read', async () => structuredClone(native));
  t.mock.method(providerRuntimeService, 'observeSession', async () => {});
  t.mock.method(provider.mutationReceipts!, 'outcome', () => outcome);
  t.mock.method(provider.mutationReceipts!, 'release', () => {});
  t.after(async () => { const pending = sessionExecutionService.unresolvedOperation('metadata-coordinator'); if (pending) sessionExecutionService.unblock('metadata-coordinator', pending, 'metadata'); t.mock.restoreAll(); closeConnection(); if (previous === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = previous; await rm(root, { recursive: true, force: true }); });
  t.mock.method(provider.sessionMetadata!, 'updateSettings', async (_reference: unknown, _settings: unknown, submitted: (receipt: ProviderSubmissionReceipt) => void) => {
    writes++; submitted({ id: 'pending-settings', payload: {} }); throw new Error('timeout before native state changed');
  });
  const operation = await service.execute({ sessionId: 'metadata-coordinator', operationId: randomUUID(), kind: 'settings', settings: { model: 'new-model' } });
  assert.equal(operation.status, 'unknown');
  assert.throws(() => sessionExecutionService.acquire('metadata-coordinator', 'run'), { code: 'METADATA_OPERATION_UNRESOLVED' });
  assert.equal((await service.recover('metadata-coordinator', operation.operationId)).status, 'unknown');
  native.settings.model = 'new-model';
  const observed = await service.recover('metadata-coordinator', operation.operationId);
  assert.equal(observed.status, 'applied'); assert.equal(observed.needsReconciliation, true);
  assert.equal(sessionsDb.getSessionById('metadata-coordinator')!.model, 'new-model');
  outcome = 'succeeded';
  assert.equal((await service.recover('metadata-coordinator', operation.operationId)).needsReconciliation, undefined);
  assert.equal(writes, 1);
  const originalSave = sessionMetadataOperationsDb.save;
  let failMirror = true;
  t.mock.method(sessionMetadataOperationsDb, 'save', (...args: Parameters<typeof originalSave>) => {
    if (args[0].kind === 'rename' && args[0].status === 'applied' && failMirror) { failMirror = false; throw new Error('database result commit failed'); }
    return originalSave(...args);
  });
  t.mock.method(provider.sessionMetadata!, 'rename', async (_reference: unknown, title: string, submitted: (receipt: ProviderSubmissionReceipt) => void) => {
    writes++; submitted({ id: 'rename-ticket', payload: {} }); native.title = title;
  });
  const rename = await service.execute({ sessionId: 'metadata-coordinator', operationId: randomUUID(), kind: 'rename', title: 'Changed title' });
  assert.equal(rename.status, 'unknown');
  assert.equal(sessionsDb.getSessionById('metadata-coordinator')!.custom_name, 'Original local title');
  assert.equal((await service.recover('metadata-coordinator', rename.operationId)).status, 'applied');
  assert.equal(sessionsDb.getSessionById('metadata-coordinator')!.custom_name, 'Changed title');
  assert.equal(writes, 2);
  let finishRename!: () => void;
  const renameGate = new Promise<void>((resolve) => { finishRename = resolve; });
  t.mock.method(provider.sessionMetadata!, 'rename', async (_reference: unknown, title: string, submitted: (receipt: ProviderSubmissionReceipt) => void) => {
    writes++; submitted({ id: 'concurrent-ticket', payload: {} }); await renameGate; native.title = title;
  });
  const concurrentId = randomUUID(); const beforeConcurrent = writes;
  const firstRename = service.execute({ sessionId: 'metadata-coordinator', operationId: concurrentId, kind: 'rename', title: 'First concurrent title' });
  const conflictingRename = service.execute({ sessionId: 'metadata-coordinator', operationId: concurrentId, kind: 'rename', title: 'Different concurrent title' });
  const conflictCheck = assert.rejects(conflictingRename, { code: 'OPERATION_ID_CONFLICT' });
  finishRename();
  assert.equal((await firstRename).status, 'applied'); await conflictCheck;
  assert.equal(writes, beforeConcurrent + 1, 'a writer waiting for admission cannot reuse an ID with a different request');
  native.active = true;
  await assert.rejects(service.execute({ sessionId: 'metadata-coordinator', kind: 'archive' }), { code: 'SESSION_BUSY' });
  assert.equal(sessionExecutionService.unresolvedOperation('metadata-coordinator'), undefined);
});
