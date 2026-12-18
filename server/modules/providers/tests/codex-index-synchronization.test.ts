import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';

import { asyncQuestionsService } from '@/modules/providers/services/async-questions.service.js';
import { closeConnection, initializeDatabase, sessionsDb } from '@/modules/database/index.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexSessionSynchronizer } from '@/modules/providers/list/codex/codex-session-synchronizer.provider.js';
import { codexThreadIndex } from '@/modules/providers/list/codex/codex-thread-index.js';
import { CodexSessionsProvider } from '@/modules/providers/list/codex/codex-sessions.provider.js';
import type { CodexAppServerConnection } from '@/shared/types.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

async function indexFixture(t: TestContext) {
  await mkdir('tmp', { recursive: true });
  const root = await mkdtemp(path.resolve('tmp/codex-index-'));
  const directory = path.join(root, '.codex/sessions/2026/01/01');
  const workspace = path.join(root, 'workspace');
  await mkdir(directory, { recursive: true });
  await mkdir(workspace);
  const previousDatabasePath = process.env.DATABASE_PATH;
  process.env.DATABASE_PATH = path.join(root, 'cloud.db');
  closeConnection();
  await initializeDatabase();
  t.mock.method(os, 'homedir', () => root);
  t.after(async () => {
    closeConnection();
    if (previousDatabasePath === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previousDatabasePath;
    await rm(root, { recursive: true, force: true });
  });
  const paths = new Map<string, string>();
  const calls: string[] = [];
  const questionHistory = new Map<string, string[]>();
  let connections = 0;
  let failure = false;
  let beforeReply: ((threadId: string, selectedPath: string) => Promise<void>) | undefined;
  const connection = {
    async call(method: string, raw: unknown) {
      assert.equal(method, 'thread/read');
      const params = raw as { threadId: string; includeTurns: boolean };
      if (params.includeTurns) {
        const ids = questionHistory.get(params.threadId);
        assert.ok(ids);
        return { thread: { id: params.threadId, path: paths.get(params.threadId),
          turns: [{ items: ids.map(id => ({ type: 'agentMessage', id })) }] } };
      }
      calls.push(params.threadId);
      if (failure) throw new Error('metadata temporarily unavailable');
      const selectedPath = paths.get(params.threadId)!;
      await beforeReply?.(params.threadId, selectedPath);
      return { thread: { id: params.threadId, path: selectedPath } };
    },
  } as CodexAppServerConnection;
  t.mock.method(codexAppServer, 'withConnection', async (run: (connection: CodexAppServerConnection) => Promise<unknown>) => {
    connections++;
    return run(connection);
  });
  const write = async (threadId: string, revision: string, historyMode = 'paginated', subagent = false) => {
    const file = path.join(directory, `rollout-${threadId}_${revision}.jsonl`);
    const rows = [
      { type: 'session_meta', payload: { id: threadId, cwd: workspace, history_mode: historyMode, ...(subagent ? { thread_source: 'subagent' } : {}) } },
      { type: 'event_msg', payload: { type: 'task_started', turn_id: revision } },
      { type: 'turn_context', payload: { turn_id: revision, cwd: workspace } },
      { type: 'event_msg', payload: { type: 'user_message', message: revision } },
      { type: 'event_msg', payload: { type: 'task_complete', turn_id: revision, last_agent_message: revision } },
    ];
    await writeFile(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
    return file;
  };
  const seed = (threadId: string, file: string) => sessionsDb.createSession(threadId, 'codex', workspace,
    'Preserved title', undefined, undefined, file);
  return { root, workspace, write, seed, paths, calls, questionHistory, get connections() { return connections; },
    fail(value: boolean) { failure = value; },
    hold(callback: typeof beforeReply) { beforeReply = callback; } };
}

test('late old-file events preserve the native current history, edit anchors and file timestamp', async t => {
  const fixture = await indexFixture(t);
  const old = await fixture.write('thread', 'old-turn');
  const current = await fixture.write('thread', 'current-turn');
  fixture.seed('thread', current);
  fixture.paths.set('thread', current);
  await new CodexSessionSynchronizer().synchronizeFile(current);
  const before = sessionsDb.getSessionById('thread');
  await new CodexSessionSynchronizer().synchronizeFile(old);
  const after = sessionsDb.getSessionById('thread');
  assert.equal(after?.jsonl_path, current);
  assert.equal(after?.custom_name, before?.custom_name);
  assert.equal(after?.updated_at, before?.updated_at);
  const provider = new CodexSessionsProvider();
  const history = await provider.fetchHistory('thread');
  assert.ok(history.messages.some(message => message.content === 'current-turn'));
  assert.ok(!history.messages.some(message => message.content === 'old-turn'));
  assert.equal((await provider.resolveEditAnchor('thread', 'old-turn')).found, false);
  assert.equal((await provider.resolveEditAnchor('thread', 'current-turn')).found, true);
});

test('full scans deduplicate physical files, skip subagents and batch native reads', async t => {
  const fixture = await indexFixture(t);
  const current = await fixture.write('one', 'current');
  await fixture.write('one', 'old');
  const second = await fixture.write('two', 'current');
  await fixture.write('child', 'current', 'paginated', true);
  fixture.paths.set('one', current);
  fixture.paths.set('two', second);
  assert.equal(await new CodexSessionSynchronizer().synchronize(), 2);
  assert.equal(sessionsDb.getSessionById('one')?.jsonl_path, current);
  assert.equal(sessionsDb.getSessionById('two')?.jsonl_path, second);
  assert.equal(sessionsDb.getSessionById('child'), null);
  assert.equal(fixture.connections, 1);
  assert.deepEqual(new Set(fixture.calls), new Set(['one', 'two']));
});

test('a scan queued during a watcher read observes a later revert after the first update commits', async t => {
  const fixture = await indexFixture(t);
  const old = await fixture.write('thread', 'old');
  const firstRevision = await fixture.write('thread', 'first');
  const secondRevision = await fixture.write('thread', 'second');
  fixture.seed('thread', old);
  fixture.paths.set('thread', firstRevision);
  const started = deferred<void>();
  const release = deferred<void>();
  let reads = 0;
  fixture.hold(async () => {
    if (++reads === 1) { started.resolve(); await release.promise; }
  });
  const watcher = new CodexSessionSynchronizer().synchronizeFile(firstRevision);
  await started.promise;
  const scan = new CodexSessionSynchronizer().synchronize();
  fixture.paths.set('thread', secondRevision);
  release.resolve();
  await Promise.all([watcher, scan]);
  assert.equal(reads, 2);
  assert.equal(sessionsDb.getSessionById('thread')?.jsonl_path, secondRevision);
  await new CodexSessionSynchronizer().synchronizeFile(old);
  assert.equal(sessionsDb.getSessionById('thread')?.jsonl_path, secondRevision);
});

test('failed metadata reads preserve the index, fail the scan and allow a later retry', async t => {
  const fixture = await indexFixture(t);
  const old = await fixture.write('thread', 'old');
  const current = await fixture.write('thread', 'current');
  fixture.seed('thread', current);
  fixture.paths.set('thread', current);
  fixture.fail(true);
  await assert.rejects(new CodexSessionSynchronizer().synchronizeFile(old), /metadata temporarily unavailable/);
  await assert.rejects(new CodexSessionSynchronizer().synchronize(), /metadata temporarily unavailable/);
  assert.equal(sessionsDb.getSessionById('thread')?.jsonl_path, current);
  fixture.fail(false);
  await new CodexSessionSynchronizer().synchronizeFile(old);
  assert.equal(sessionsDb.getSessionById('thread')?.jsonl_path, current);
});

test('a mapping changed during native lookup is not resurrected or overwritten', async t => {
  const fixture = await indexFixture(t);
  const old = await fixture.write('thread', 'old');
  const current = await fixture.write('thread', 'current');
  const fork = await fixture.write('fork', 'fork-turn');
  fixture.seed('thread', old);
  fixture.paths.set('thread', current);
  const started = deferred<void>();
  const release = deferred<void>();
  fixture.hold(async () => { started.resolve(); await release.promise; });
  const update = new CodexSessionSynchronizer().synchronizeFile(current);
  await started.promise;
  sessionsDb.repointSessionToProviderSession('thread', { providerSessionId: 'fork', jsonlPath: fork });
  release.resolve();
  assert.equal(await update, null);
  assert.equal(sessionsDb.getSessionById('thread')?.jsonl_path, fork);
  assert.equal(sessionsDb.getSessionByProviderSessionId('thread'), null);
});

test('legacy singleton discovery remains available without a native process', async t => {
  const fixture = await indexFixture(t);
  fixture.fail(true);
  const legacy = await fixture.write('legacy', 'legacy-turn', 'legacy');
  await new CodexSessionSynchronizer().synchronizeFile(legacy);
  assert.equal(sessionsDb.getSessionById('legacy')?.jsonl_path, legacy);
  assert.equal(fixture.connections, 0);
});

test('paginated events repair an already-stale index and coalesce a same-thread burst', async t => {
  const fixture = await indexFixture(t);
  const old = await fixture.write('thread', 'old');
  const current = await fixture.write('thread', 'current');
  fixture.seed('thread', old);
  fixture.paths.set('thread', current);
  await new CodexSessionSynchronizer().synchronizeFile(old);
  assert.equal(sessionsDb.getSessionById('thread')?.jsonl_path, current);
  const beforeReads = fixture.calls.length;
  const updates = Array.from({ length: 5 }, () => codexThreadIndex.synchronize('thread', () => true, async currentPath => currentPath));
  assert.deepEqual(await Promise.all(updates), Array(5).fill(current));
  assert.equal(sessionsDb.getSessionById('thread')?.jsonl_path, current);
  assert.equal(fixture.calls.length - beforeReads, 1);
});

test('native lookup assigns the transcript to the app row while preserving its title', async t => {
  const fixture = await indexFixture(t);
  const current = await fixture.write('native-thread', 'current');
  fixture.paths.set('native-thread', current);
  sessionsDb.createAppSession('app-id', 'codex', fixture.workspace, 'User title');
  sessionsDb.assignProviderSessionId('app-id', 'native-thread');
  assert.equal(await new CodexSessionSynchronizer().synchronizeFile(current), 'app-id');
  assert.equal(sessionsDb.getSessionById('app-id')?.jsonl_path, current);
  assert.equal(sessionsDb.getSessionById('app-id')?.custom_name, 'User title');
  assert.equal(sessionsDb.getSessionById('native-thread'), null);
});

test('native metadata pointing to another thread is rejected without changing the index', async t => {
  const fixture = await indexFixture(t);
  const old = await fixture.write('thread', 'old');
  const current = await fixture.write('thread', 'current');
  const foreign = await fixture.write('other', 'foreign');
  fixture.seed('thread', current);
  fixture.paths.set('thread', foreign);
  await assert.rejects(new CodexSessionSynchronizer().synchronizeFile(old), { code: 'CODEX_INDEX_METADATA_INVALID' });
  assert.equal(sessionsDb.getSessionById('thread')?.jsonl_path, current);
});

test('superseded threads are skipped before starting metadata reads', async t => {
  const fixture = await indexFixture(t);
  const old = await fixture.write('thread', 'old');
  fixture.seed('thread', old);
  sessionsDb.markProviderSessionSuperseded({ providerSessionId: 'thread', provider: 'codex', sessionId: 'thread', jsonlPath: old });
  assert.equal(await new CodexSessionSynchronizer().synchronizeFile(old), null);
  assert.equal(fixture.connections, 0);
});

test('a failed app-server handshake rejects all batched lookups without replacing paths', async t => {
  const fixture = await indexFixture(t);
  const old = await fixture.write('thread', 'old');
  const current = await fixture.write('thread', 'current');
  fixture.seed('thread', current);
  t.mock.method(codexAppServer, 'withConnection', async () => { throw new Error('handshake failed'); });
  await assert.rejects(new CodexSessionSynchronizer().synchronizeFile(old), /handshake failed/);
  assert.equal(sessionsDb.getSessionById('thread')?.jsonl_path, current);
});

test('a vanished canonical transcript does not replace an existing valid index', async t => {
  const fixture = await indexFixture(t);
  const old = await fixture.write('thread', 'old');
  const current = await fixture.write('thread', 'current');
  fixture.seed('thread', current);
  fixture.paths.set('thread', path.join(fixture.root, 'missing.jsonl'));
  await assert.rejects(new CodexSessionSynchronizer().synchronizeFile(old), { code: 'CODEX_INDEX_METADATA_INVALID' });
  assert.equal(sessionsDb.getSessionById('thread')?.jsonl_path, current);
});

test('1,000 concurrent thread updates bound both native calls and file work', async t => {
  const fixture = await indexFixture(t);
  let reads = 0;
  let applies = 0;
  let peakReads = 0;
  let peakApplies = 0;
  const tick = () => new Promise<void>(resolve => setImmediate(resolve));
  fixture.hold(async () => {
    peakReads = Math.max(peakReads, ++reads);
    await tick();
    reads--;
  });
  const updates = Array.from({ length: 1000 }, (_, i) => {
    const id = String(i);
    fixture.paths.set(id, id);
    return codexThreadIndex.synchronize(id, () => true, async current => {
      peakApplies = Math.max(peakApplies, ++applies);
      await tick();
      applies--;
      return current;
    });
  });
  assert.deepEqual(await Promise.all(updates), Array.from({ length: 1000 }, (_, i) => String(i)));
  assert.ok(peakReads > 0 && peakReads <= 8);
  assert.ok(peakApplies > 0 && peakApplies <= 8);
  assert.equal(fixture.connections, 1);
});

test('title discovery handles a multi-block UTF-8 task row without a final newline', async t => {
  const fixture = await indexFixture(t);
  const file = await fixture.write('legacy', 'old', 'legacy');
  await appendFile(file, JSON.stringify({ type: 'event_msg', payload: {
    type: 'task_complete', padding: '测'.repeat(50000), last_agent_message: '新的标题',
  } }));
  await new CodexSessionSynchronizer().synchronizeFile(file);
  assert.equal(sessionsDb.getSessionById('legacy')?.custom_name, '新的标题');
});

test('same-thread rewind keeps inherited questions and rejects only those past the cutoff', async t => {
  const fixture = await indexFixture(t);
  const id = 'rewound';
  const before = await fixture.write(id, 'before');
  const after = await fixture.write(id, 'after');
  fixture.seed(id, before);
  for (const messageId of ['inherited', 'removed']) {
    asyncQuestionsService.record(id, id, messageId, [{ title: messageId }]);
  }
  fixture.paths.set(id, after);
  fixture.questionHistory.set(id, ['inherited']);
  const synchronizer = new CodexSessionSynchronizer();
  await synchronizer.synchronizeFile(before);
  assert.equal(sessionsDb.getSessionById(id)?.jsonl_path, after);
  assert.deepEqual(asyncQuestionsService.list(id).map(message => message.status), ['pending', 'retired']);
  assert.throws(() => asyncQuestionsService.claim(id, 'removed', 'late', ['A']), { code: 'QUESTION_RETIRED' });
  assert.equal(asyncQuestionsService.claim(id, 'inherited', 'valid', ['B'])?.status, 'submitting');
});

test('a full scan of 1,000 transcripts caps concurrent thread/read requests', async t => {
  const fixture = await indexFixture(t);
  let inflight = 0;
  let peak = 0;
  fixture.hold(async () => {
    peak = Math.max(peak, ++inflight);
    await new Promise<void>(resolve => setImmediate(resolve));
    inflight--;
  });
  for (let i = 0; i < 1000; i++) {
    const id = `scan-${i}`;
    fixture.paths.set(id, await fixture.write(id, 'current'));
  }
  assert.equal(await new CodexSessionSynchronizer().synchronize(), 1000);
  assert.equal(new Set(fixture.calls).size, 1000);
  assert.ok(peak > 0 && peak <= 8);
  assert.equal(fixture.connections, 1);
});
