import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';

import { initializeDatabase, closeConnection, sessionsDb, sessionStateDb, asyncQuestionsDb, sessionHistoryOperationsDb } from '@/modules/database/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { sessionHistoryOperationsService as service } from '@/modules/providers/services/session-history-operations.service.js';
import { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';
import type { ProviderHistorySnapshot } from '@/shared/index.js';

async function fixture(t: TestContext, run: (state: { snapshot: ProviderHistorySnapshot; calls: string[] }) => Promise<void>) {
  await mkdir('tmp/runtime', { recursive: true });
  const root = await mkdtemp(path.resolve('tmp/runtime/history-operations-'));
  const previous = process.env.DATABASE_PATH;
  closeConnection();
  process.env.DATABASE_PATH = path.join(root, 'app.db');
  await initializeDatabase();
  sessionsDb.createAppSession('app-history', 'codex', root, 'Example');
  sessionsDb.assignProviderSessionId('app-history', 'native-history');
  const state = { snapshot: { nativeSessionId: 'native-history', path: path.join(root, 'before.jsonl'), turnIds: ['a', 'b', 'c'], active: false,
    canRevert: true, restoredInput: { content: 'original b' }, queuedInputs: [] } as ProviderHistorySnapshot, calls: [] as string[] };
  const provider = providerRegistry.resolveProvider('codex');
  t.mock.method(provider.historyOperations!, 'inspect', async () => structuredClone(state.snapshot));
  t.mock.method(provider.historyOperations!, 'revert', async () => {
    state.calls.push('revert'); state.snapshot.turnIds = ['a']; state.snapshot.path = path.join(root, 'after.jsonl'); return structuredClone(state.snapshot);
  });
  t.mock.method(provider.historyOperations!, 'hasInput', async () => true);
  t.mock.method(provider.sessionQueue!, 'hasInput', async () => false);
  t.mock.method(provider.sessionQueue!, 'remove', async (_reference: unknown, id: string) => { state.calls.push(id); state.snapshot.queuedInputs = state.snapshot.queuedInputs.filter((item) => item.id !== id); });
  try { await run(state); }
  finally {
    const blocked = sessionExecutionService.unresolvedOperation('app-history');
    if (blocked) sessionExecutionService.unblock('app-history', blocked);
    t.mock.restoreAll(); closeConnection();
    if (previous === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = previous;
    await rm(root, { recursive: true, force: true });
  }
}

const request = async (overrides = {}) => ({ previewToken: (await service.preview('app-history', 'b')).previewToken, sessionId: 'app-history', targetTurnId: 'b', historyVersion: 0, operationId: randomUUID(), kind: 'revert' as const, ...overrides });

test('native revert keeps both IDs, commits path/version and is idempotent', async (t) => fixture(t, async (state) => {
  const input = await request();
  const result = await service.execute(input);
  assert.equal(result.status, 'applied');
  assert.equal(result.historyVersion, 1);
  assert.equal(sessionsDb.getSessionById('app-history')!.provider_session_id, 'native-history');
  assert.equal(sessionsDb.getSessionById('app-history')!.jsonl_path, state.snapshot.path);
  assert.equal(sessionsDb.isProviderSessionSuperseded('native-history', 'codex'), false);
  assert.equal(JSON.stringify(await service.execute(input)), JSON.stringify(result));
  assert.deepEqual(state.calls, ['revert']);
}));

test('RPC failure after persisted revert is reconciled as applied', async (t) => fixture(t, async (state) => {
  const provider = providerRegistry.resolveProvider('codex');
  t.mock.method(provider.historyOperations!, 'revert', async () => { state.snapshot.turnIds = ['a']; throw new Error('connection closed after commit'); });
  assert.equal((await service.execute(await request())).status, 'applied');
  assert.equal(sessionStateDb.get('app-history').historyVersion, 1);
}));

test('unmodified history after RPC failure is failed without changing version', async (t) => fixture(t, async () => {
  t.mock.method(providerRegistry.resolveProvider('codex').historyOperations!, 'revert', async () => { throw new Error('rejected'); });
  assert.equal((await service.execute(await request())).status, 'failed');
  assert.equal(sessionStateDb.get('app-history').historyVersion, 0);
}));

test('queue partial cancellation is recoverable and never reaches revert', async (t) => fixture(t, async (state) => {
  state.snapshot.queuedInputs = [{ id: 'q1', clientId: 'i1', input: { content: 'first queued' } }, { id: 'q2', clientId: 'i2', input: { content: 'second queued' } }];
  t.mock.method(providerRegistry.resolveProvider('codex').sessionQueue!, 'remove', async (_reference: unknown, id: string) => {
    if (id === 'q2') throw new Error('queue delete failed');
    state.calls.push(id); state.snapshot.queuedInputs = state.snapshot.queuedInputs.filter((item) => item.id !== id);
  });
  const result = await service.execute(await request());
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.cancelledQueuedInputs?.map((input) => input.content), ['first queued']);
  assert.deepEqual(state.calls, ['q1']);
}));

test('unknown outcome blocks runs and read-only recovery clears it', async (t) => fixture(t, async (state) => {
  const native = providerRegistry.resolveProvider('codex').historyOperations!;
  const realInspect = native.inspect;
  let reads = 0;
  t.mock.method(native, 'inspect', async () => { if (++reads > 3) throw new Error('native offline'); return structuredClone(state.snapshot); });
  const result = await service.execute(await request());
  assert.equal(result.status, 'unknown');
  assert.throws(() => sessionExecutionService.acquire('app-history', 'run'), { code: 'HISTORY_OPERATION_UNRESOLVED' });
  t.mock.method(native, 'inspect', realInspect);
  assert.equal((await service.recover('app-history', result.operationId)).status, 'applied');
  const lease = sessionExecutionService.acquire('app-history', 'run'); lease.release();
  assert.equal(state.calls.length, 1);
}));

test('stale preview and concurrent mutation cannot write native history', async (t) => fixture(t, async (state) => {
  await assert.rejects(service.execute(await request({ historyVersion: 2 })), { code: 'HISTORY_VERSION_CHANGED' });
  const lease = sessionExecutionService.acquire('app-history', 'run');
  try { await assert.rejects(service.execute(await request()), { code: 'SESSION_BUSY' }); }
  finally { lease.release(); }
  assert.deepEqual(state.calls, []);
}));

test('revert revokes removed questions and restores an unanswered surviving question', async (t) => fixture(t, async () => {
  const common = { sessionId: 'app-history', threadId: 'native-history', historyVersion: 0, createdAt: new Date().toISOString(), questions: [{ id: 'q', question: 'Choose', options: [] }] };
  asyncQuestionsDb.record({ ...common, messageId: 'surviving', sourceTurnId: 'a', answerSourceTurnId: 'c', status: 'answered', answers: ['yes'] });
  asyncQuestionsDb.record({ ...common, messageId: 'dismissed', sourceTurnId: 'a', status: 'dismissed' });
  asyncQuestionsDb.record({ ...common, messageId: 'removed', sourceTurnId: 'b', status: 'pending' });
  await service.execute(await request());
  assert.equal(asyncQuestionsDb.get('app-history', 'native-history', 'removed')!.status, 'revoked');
  assert.equal(asyncQuestionsDb.get('app-history', 'native-history', 'dismissed')!.status, 'dismissed');
  const surviving = asyncQuestionsDb.get('app-history', 'native-history', 'surviving')!;
  assert.equal(surviving.status, 'pending'); assert.equal(surviving.answers, undefined); assert.equal(surviving.historyVersion, 1);
}));

test('edit send reserves one stable receipt and startup recovery never resends', async (t) => fixture(t, async () => {
  const operation = await service.execute({ ...await request(), kind: 'edit-send', replacementInput: { content: 'edited b' } });
  const sending = service.beginSend('app-history', operation.operationId);
  assert.equal(sending.sendStatus, 'submitting'); assert.ok(sending.sendClientId);
  assert.throws(() => service.beginSend('app-history', operation.operationId), { code: 'EDIT_SEND_ALREADY_SUBMITTED' });
  service.restorePending();
  assert.equal(sessionExecutionService.unresolvedOperation('app-history'), operation.operationId);
  assert.equal((await service.recover('app-history', operation.operationId)).sendStatus, 'accepted');
  assert.equal(sessionHistoryOperationsDb.pending().length, 0);
}));


test('an unchanged prefix during RPC timeout stays blocked until a late rejection arrives', async (t) => fixture(t, async () => {
  const provider = providerRegistry.resolveProvider('codex');
  let outcome = 'pending';
  t.mock.method(provider.mutationReceipts!, 'outcome', () => outcome);
  t.mock.method(provider.mutationReceipts!, 'release', () => {});
  t.mock.method(provider.historyOperations!, 'revert', async (_reference: unknown, _turn: string, onSubmitted: (value: unknown) => void) => {
    onSubmitted({ id: 'timed-out-revert', payload: {} });
    throw new Error('timeout while the native request continues');
  });
  const operation = await service.execute(await request());
  assert.equal(operation.status, 'unknown');
  assert.equal((await service.recover('app-history', operation.operationId)).status, 'unknown');
  outcome = 'rejected';
  assert.equal((await service.recover('app-history', operation.operationId)).status, 'failed');
  assert.equal(sessionExecutionService.unresolvedOperation('app-history'), undefined);
}));

test('an applied prefix waits for its RPC receipt before an edit may send', async (t) => fixture(t, async (state) => {
  const provider = providerRegistry.resolveProvider('codex');
  let outcome = 'pending';
  t.mock.method(provider.mutationReceipts!, 'outcome', () => outcome);
  t.mock.method(provider.mutationReceipts!, 'release', () => {});
  t.mock.method(provider.historyOperations!, 'revert', async (_reference: unknown, _turn: string, onSubmitted: (value: unknown) => void) => {
    onSubmitted({ id: 'persisted-pending-revert', payload: {} }); state.snapshot.turnIds = ['a'];
    throw new Error('timeout after history publication');
  });
  const operation = await service.execute({ ...await request(), kind: 'edit-send' });
  assert.equal(operation.status, 'applied'); assert.equal(operation.needsReconciliation, true);
  assert.throws(() => service.beginSend('app-history', operation.operationId), { code: 'HISTORY_OPERATION_UNRESOLVED' });
  outcome = 'succeeded';
  const recovered = await service.recover('app-history', operation.operationId);
  assert.equal(recovered.needsReconciliation, undefined); assert.equal(recovered.historyVersion, 1);
  assert.equal(service.beginSend('app-history', operation.operationId).sendStatus, 'submitting');
  await service.settleSend('app-history', operation.operationId);
}));

test('queue cancellation timeout remains blocked and late deletion preserves the recoverable input', async (t) => fixture(t, async (state) => {
  const provider = providerRegistry.resolveProvider('codex');
  state.snapshot.queuedInputs = [{ id: 'pending-delete', clientId: 'queued-client', input: { content: 'recover this input' } }];
  let outcome = 'pending';
  t.mock.method(provider.mutationReceipts!, 'outcome', () => outcome);
  t.mock.method(provider.mutationReceipts!, 'release', () => {});
  t.mock.method(provider.sessionQueue!, 'remove', async (_reference: unknown, _id: string, onSubmitted: (value: unknown) => void) => {
    onSubmitted({ id: 'delete-receipt', payload: {} });
    throw new Error('timeout before native queue deletion');
  });
  const operation = await service.execute(await request());
  assert.equal(operation.status, 'unknown');
  assert.deepEqual(operation.cancelledQueuedInputs, []);
  assert.throws(() => sessionExecutionService.acquire('app-history', 'run'), { code: 'HISTORY_OPERATION_UNRESOLVED' });
  state.snapshot.queuedInputs = [];
  assert.equal((await service.recover('app-history', operation.operationId)).status, 'unknown');
  outcome = 'succeeded';
  const recovered = await service.recover('app-history', operation.operationId);
  assert.equal(recovered.status, 'failed');
  assert.deepEqual(recovered.cancelledQueuedInputs?.map((input) => input.content), ['recover this input']);
  assert.deepEqual(state.calls, []);
  assert.equal(sessionHistoryOperationsDb.get(operation.operationId)!.cancellationReceipts.length, 0);
  assert.equal(sessionExecutionService.unresolvedOperation('app-history'), undefined);
}));

test('cancelling a browser edit that was never submitted blocks its late frame without changing native history', async (t) => fixture(t, async (state) => {
  const id = randomUUID(); const cancelled = service.cancelUnsubmitted('app-history', id, 'b', 0);
  assert.equal(cancelled.status, 'failed');
  const late = await service.execute({ sessionId: 'app-history', operationId: id, previewToken: 'cancelled', targetTurnId: 'b', historyVersion: 0, kind: 'edit-send', replacementInput: { content: 'late input' } });
  assert.equal(late.status, 'failed'); assert.deepEqual(state.calls, []); assert.equal(sessionStateDb.get('app-history').historyVersion, 0);
}));

test('preview rejects appended turns and changed queue contents before any writes', async (t) => fixture(t, async (state) => {
  const original = await request();
  state.snapshot.turnIds.push('new-turn');
  await assert.rejects(service.execute(original), { code: 'HISTORY_VERSION_CHANGED' });
  state.snapshot.queuedInputs.push({ id: 'q', clientId: 'client', input: { content: 'before' } });
  const edit = await request();
  state.snapshot.queuedInputs[0].input.content = 'after';
  await assert.rejects(service.execute({ ...edit, kind: 'edit-send' }), { code: 'HISTORY_VERSION_CHANGED' });
  assert.deepEqual(state.calls, []);
}));
