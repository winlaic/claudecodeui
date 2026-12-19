import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';

import { sessionsDb } from '@/modules/database/index.js';
import { identifyCodexWriterConflict } from '@/modules/providers/list/codex/codex-writer-conflict.js';
import { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';
import { sessionWriterRecoveryService as recovery } from '@/modules/providers/services/session-writer-recovery.service.js';
import { AppError } from '@/shared/index.js';

const threadId = '01a289f0-d7cb-7683-aa10-6486346fafd0';
const writer = { pid: 123456789, executable: '/Applications/ChatGPT.app/codex', startedAt: 'Sat Dec 19 20:20:28 2026', cwd: '/', threadIds: [threadId] };
function harness(t: TestContext) {
  t.mock.method(sessionsDb, 'getSessionById', () => ({ provider: 'codex', provider_session_id: threadId }));
  const release = t.mock.fn();
  t.mock.method(sessionExecutionService, 'acquireSessionWrite', async () => ({ release }));
  const signal = t.mock.method(process, 'kill', () => true);
  const inspect = t.mock.method(recovery, 'inspect', async () => writer as typeof writer | null);
  return { release, signal, inspect };
}

test('only the rejected native resume conflict gets a structured recovery code', () => {
  const details = { method: 'thread/resume', outcome: 'rejected', rpcCode: -32603 };
  const native = new AppError(`thread ${threadId} already has an active writer`, { code: 'CODEX_APP_SERVER_ERROR', details });
  const identified = identifyCodexWriterConflict(native, threadId) as AppError;
  assert.equal(identified.code, 'CODEX_THREAD_WRITER_CONFLICT');
  assert.equal((identified.details as { threadId: string }).threadId, threadId);
  for (const other of [new Error(native.message), new AppError(native.message, { code: native.code, details: { ...details, outcome: 'unknown' } }),
    new AppError(native.message, { code: native.code, details: { ...details, method: 'turn/start' } }), new AppError(`Example: ${native.message}`, { code: native.code, details })]) {
    assert.equal(identifyCodexWriterConflict(other, threadId), other);
  }
  assert.equal(identifyCodexWriterConflict(native, 'different-thread'), native);
  for (const method of ['thread/queue/list', 'thread/queue/add']) {
    const queued = new AppError(native.message, { code: native.code, details: { ...details, method } });
    assert.equal((identifyCodexWriterConflict(queued, threadId) as AppError).code, 'CODEX_THREAD_WRITER_CONFLICT');
  }
});

test('preview is read-only and confirmation sends one SIGTERM before waiting for release', async (t) => {
  const { signal, inspect, release } = harness(t);
  const preview = await recovery.preview('session');
  assert.deepEqual(preview.writer, writer);
  assert.equal(signal.mock.callCount(), 0);
  let reads = 0;
  inspect.mock.mockImplementation(async () => reads++ === 0 ? writer : null);
  await recovery.terminate('session', preview.token);
  assert.deepEqual(signal.mock.calls.map(call => call.arguments), [[writer.pid, 'SIGTERM']]);
  assert.equal(release.mock.callCount(), 1);
  await assert.rejects(recovery.terminate('session', preview.token), /no longer valid/);
  assert.equal(signal.mock.callCount(), 1);
});

for (const changed of [{ ...writer, startedAt: 'different start time' }, { ...writer, pid: 12 }, { ...writer, threadIds: [threadId, 'another-thread'] }]) {
  test(`confirmation rejects changed writer identity ${JSON.stringify(changed)}`, async (t) => {
    const { signal, inspect, release } = harness(t);
    const preview = await recovery.preview('session');
    inspect.mock.mockImplementation(async () => changed);
    await assert.rejects(recovery.terminate('session', preview.token), /changed/);
    assert.equal(signal.mock.callCount(), 0);
    assert.equal(release.mock.callCount(), 1);
  });
}

test('expired, wrong-session and changed-thread confirmations never signal a process', async (t) => {
  const { signal } = harness(t);
  const preview = await recovery.preview('session');
  await assert.rejects(recovery.terminate('another-session', preview.token), /no longer valid/);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 61_000);
  await assert.rejects(recovery.terminate('session', preview.token), /expired/);
  const next = await recovery.preview('session');
  t.mock.method(sessionsDb, 'getSessionById', () => ({ provider: 'codex', provider_session_id: '01a289f0-d7cb-7683-aa10-6486346fafd1' }));
  await assert.rejects(recovery.terminate('session', next.token), /thread changed/);
  assert.equal(signal.mock.callCount(), 0);
});

test('an already released writer needs no termination, but a replacement after an empty preview needs new consent', async (t) => {
  const { signal, inspect } = harness(t);
  const preview = await recovery.preview('session');
  inspect.mock.mockImplementation(async () => null);
  await recovery.terminate('session', preview.token);
  const empty = await recovery.preview('session');
  inspect.mock.mockImplementation(async () => writer);
  await assert.rejects(recovery.terminate('session', empty.token), /changed/);
  assert.equal(signal.mock.callCount(), 0);
});

test('signal failure releases the execution lease and never escalates to SIGKILL', async (t) => {
  const { signal, release } = harness(t);
  const preview = await recovery.preview('session');
  signal.mock.mockImplementation(() => { throw Object.assign(new Error('denied'), { code: 'EPERM' }); });
  await assert.rejects(recovery.terminate('session', preview.token), /could not be stopped/);
  assert.equal(signal.mock.callCount(), 1);
  assert.equal(release.mock.callCount(), 1);
});
