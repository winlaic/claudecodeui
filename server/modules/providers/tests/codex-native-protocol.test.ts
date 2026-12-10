import assert from 'node:assert/strict';
import test from 'node:test';
import { CodexHistoryOperations } from '@/modules/providers/list/codex/codex-history-operations.provider.js';

import { createNativeCodexFixture, waitForNative } from '@/modules/providers/tests/fixtures/codex-native.fixture.js';
import { CodexHistoryReader } from '@/modules/providers/list/codex/codex-history.reader.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';

test('real native engine: fork, paginated history, same-ID revert, queue restoration and deletion dependencies', {
  skip: process.env.CODEX_NATIVE_TEST !== '1', timeout: 120_000,
}, async (t) => {
  const fixture = await createNativeCodexFixture();
  t.after(() => fixture.close());
  t.mock.method(codexAppServer, 'resolveCommand', () => fixture.launch);
  t.after(() => codexAppServer.closeConnections());
  assert.equal(fixture.version, '0.172.0');
  console.log('[INFO] Native protocol fixture started', { root: fixture.root, version: fixture.version });
  let threadId = '';
  let first = '';
  await fixture.run(async (rpc, connection) => {
    const completed = new Map<string, string>();
    const stop = connection.onNotification((method, raw) => {
      if (method === 'turn/completed') {
        const params = raw as { turn: { id: string; status: string } };
        completed.set(params.turn.id, params.turn.status);
      }
    });
    try {
      const start = await rpc.call('thread/start', { cwd: fixture.project, historyMode: 'paginated', sandbox: 'read-only', approvalPolicy: 'never' });
      threadId = start.thread.id;
      const turn = async (marker: string) => {
        const result = await rpc.call('turn/start', { threadId, input: [{ type: 'text', text: marker, text_elements: [] }], clientUserMessageId: marker });
        await waitForNative(() => completed.has(result.turn.id));
        assert.equal(completed.get(result.turn.id), 'completed');
        return result.turn.id;
      };
      first = await turn('native-test-first');
      const second = await turn('native-test-second');
      const history = new CodexHistoryReader();
      const rendered = [];
      let cursor: string | undefined;
      do {
        const page = await history.read('native-app', threadId, 0, { limit: 1, cursor });
        assert.equal(page.messages.length, 1);
        rendered.unshift(...page.messages);
        cursor = page.cursor ?? undefined;
        if (!page.hasMore) { assert.equal(page.totalKnown, true); assert.equal(page.total, 4); }
      } while (cursor);
      assert.deepEqual(rendered.map((message) => message.content), ['native-test-first', 'reply native-test-first', 'native-test-second', 'reply native-test-second']);
      assert.equal(rendered[0].transcriptAnchorId, first);
      assert.equal(rendered[2].transcriptAnchorId, second);
      const fork = await rpc.call('thread/fork', { threadId, lastTurnId: first, excludeTurns: true, deferGoalContinuation: true });
      assert.notEqual(fork.thread.id, threadId);
      assert.deepEqual((await rpc.call('thread/turns/list', { threadId: fork.thread.id })).data.map((entry) => entry.id), [first]);
      const reverted = await rpc.call('thread/revert', { threadId, beforeTurnId: second });
      assert.equal(reverted.thread.id, threadId);
      assert.notEqual(reverted.thread.path, start.thread.path);
      assert.deepEqual(reverted.thread.turns, []);
      assert.deepEqual((await rpc.call('thread/turns/list', { threadId, cursor: reverted.turnsBackwardsCursor })).data.map((entry) => entry.id), [first]);
      await turn('native-test-replacement');
      assert.deepEqual(fixture.inputs.at(-1)?.markers, ['native-test-first', 'native-test-replacement']);
      const beforeFirst = await rpc.call('thread/revert', { threadId, beforeTurnId: first });
      assert.equal(beforeFirst.thread.id, threadId);
      assert.deepEqual((await rpc.call('thread/turns/list', { threadId })).data, []);
      console.log('[INFO] Verified fork boundaries, model input and first-turn same-ID revert');
    } finally { stop(); }
  });
  // A second callback must retain the same loaded native thread, without resume.
  await fixture.run(async (rpc) => {
    assert.equal((await rpc.call('thread/read', { threadId })).thread.id, threadId);
    const pending = await rpc.call('turn/start', { threadId, input: [{ type: 'text', text: 'native-test-hold', text_elements: [] }] });
    await waitForNative(() => fixture.inputs.some((input) => input.marker === 'native-test-hold'));
    for (const marker of ['native-test-queue-a', 'native-test-queue-b', 'native-test-queue-c']) {
      await rpc.call('thread/queue/add', { threadId, input: [{ type: 'text', text: marker, text_elements: [] }], clientUserMessageId: marker });
    }
    const queue = (await rpc.call('thread/queue/list', { threadId })).data;
    assert.equal(queue.length, 3);
    await rpc.call('thread/queue/update', { threadId, queuedSubmissionId: queue[1].id, input: [{ type: 'text', text: 'native-test-queue-b-edited', text_elements: [] }] });
    await rpc.call('thread/queue/reorder', { threadId, queuedSubmissionIds: queue.map((entry) => entry.id).reverse() });
    await rpc.call('thread/queue/delete', { threadId, queuedSubmissionId: queue[0].id });
    assert.deepEqual((await rpc.call('thread/queue/list', { threadId })).data.map((entry) => entry.clientUserMessageId), ['native-test-queue-c', 'native-test-queue-b']);
    assert.ok(pending.turn.id);
    console.log('[INFO] Verified native queue update, reorder and delete');
  });
  await fixture.restart();
  await fixture.run(async (rpc, connection) => {
    assert.ok((await rpc.call('thread/turns/list', { threadId })).data.length);
    const cold = await new CodexHistoryOperations().inspect({ nativeSessionId: threadId, projectPath: fixture.project });
    assert.equal(cold.queuedInputs.length, 2);
    await rpc.call('thread/resume', { threadId, excludeTurns: true });
    const queue = (await rpc.call('thread/queue/list', { threadId })).data;
    assert.deepEqual(queue.map((entry) => entry.clientUserMessageId), ['native-test-queue-c', 'native-test-queue-b']);
    const completions = new Set<string>();
    const stop = connection.onNotification((method, raw) => {
      if (method === 'turn/completed') completions.add((raw as { turn: { id: string } }).turn.id);
    });
    try {
      const started = await rpc.call('thread/queue/start', { threadId, queuedSubmissionId: queue[0].id });
      await waitForNative(() => completions.has(started.turn.id));
      assert.equal(fixture.inputs.filter((entry) => entry.marker === 'native-test-queue-c').length, 1);
      console.log('[INFO] Verified queue process restoration and single explicit execution');
    } finally { stop(); }
    await rpc.call('thread/name/set', { threadId, name: '原生测试标题' });
    assert.equal((await rpc.call('thread/read', { threadId })).thread.name, '原生测试标题');
    const fork = await rpc.call('thread/fork', { threadId, excludeTurns: true, deferGoalContinuation: true });
    await rpc.call('thread/archive', { threadId: fork.thread.id });
    await rpc.call('thread/unarchive', { threadId: fork.thread.id });
    // Ordinary forks also keep durable history references; source deletion must be refused.
    await assert.rejects(rpc.call('thread/delete', { threadId }));
    assert.ok((await rpc.call('thread/items/list', { threadId: fork.thread.id })).data.length);
    const attached = await rpc.call('thread/fork', { threadId: fork.thread.id, attachToSource: true, excludeTurns: true });
    await assert.rejects(rpc.call('thread/delete', { threadId: fork.thread.id }));
    await rpc.call('thread/delete', { threadId: attached.thread.id });
    await rpc.call('thread/delete', { threadId: fork.thread.id });
    console.log('[INFO] Verified names, archive, ordinary and attached fork source-delete rejection, and leaf deletion');
    const ephemeral = await rpc.call('thread/start', { cwd: fixture.project, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never' });
    assert.equal(ephemeral.thread.path, null);
  });
});
