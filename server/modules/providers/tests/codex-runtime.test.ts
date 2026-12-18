import assert from 'node:assert/strict';
import test from 'node:test';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { attachCodexPermissions } from '@/modules/providers/list/codex/codex-main-permissions.js';
import { createCodexMainEvents } from '@/modules/providers/list/codex/codex-main-events.js';
import { codexRuntime } from '@/modules/providers/list/codex/codex-runtime.provider.js';
import { CodexSessionsProvider } from '@/modules/providers/list/codex/codex-sessions.provider.js';
import type { AnyRecord, CodexAppServerConnection, ProviderRuntimeContext } from '@/shared/types.js';
import { AppError } from '@/shared/utils.js';

const context: ProviderRuntimeContext = {
  resolveProviderSessionId: (id) => id ? 'native-thread' : null,
  resolveResumeModel: async () => 'test-model',
  getProviderModels: async () => ({ OPTIONS: [], DEFAULT: 'test-model' }),
  normalizeMessage: (raw, sessionId) => new CodexSessionsProvider().normalizeMessage(raw, sessionId),
  isProviderInstalled: async () => true,
};
type ConnectionRun = (connection: CodexAppServerConnection) => Promise<unknown>;

function connectionHarness() {
  const calls: Array<{ method: string; params: AnyRecord }> = [];
  const responses: Array<{ id: string | number; result: unknown }> = [];
  const notifications = new Set<(method: string, params: unknown) => void>();
  const requests = new Set<(id: string | number, method: string, params: unknown) => void>();
  const notify = (method: string, params: AnyRecord) => { for (const handler of notifications) handler(method, { threadId: 'native-thread', ...params }); };
  const complete = () => notify('turn/completed', { turn: { id: 'turn-1', status: 'completed' } });
  const connection: CodexAppServerConnection = {
    async call(method, raw) {
      const params = raw as AnyRecord;
      calls.push({ method, params });
      if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 'native-thread' } };
      if (method === 'turn/start') {
        notify('turn/started', { turn: { id: 'turn-1' } });
        return { turn: { id: 'turn-1' } };
      }
      if (method === 'turn/steer') return { turnId: 'turn-1' };
      return {};
    },
    onNotification(handler) { notifications.add(handler); return () => { notifications.delete(handler); }; },
    onRequest(handler) { requests.add(handler); return () => { requests.delete(handler); }; },
    onExit() { return () => {}; },
    respond(id, result) { responses.push({ id, result }); complete(); },
    reject() { throw new Error('Unexpected RPC rejection'); },
  };
  return { connection, calls, responses, notify, complete, request(id: string | number, method: string, params: AnyRecord) {
    for (const handler of requests) handler(id, method, { threadId: 'native-thread', ...params });
  } };
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('Timed out waiting for runtime');
}

for (const permissionMode of ['default', 'acceptEdits', 'bypassPermissions']) {
  for (const resumed of [false, true]) {
    test(`Codex app-server preserves ${permissionMode}, resume=${resumed}, images and streamed item identity`, async (t) => {
      const harness = connectionHarness();
      t.mock.method(codexAppServer, 'withConnection', async (run: ConnectionRun) => run(harness.connection));
      const messages: AnyRecord[] = [];
      const run = codexRuntime.run('', { sessionId: resumed ? 'app-session' : undefined, permissionMode, cwd: process.cwd(), images: [{ path: 'public/favicon.png', mimeType: 'image/png' }] }, { send: (message) => messages.push(message as AnyRecord) }, context);
      await waitFor(() => harness.calls.some((call) => call.method === 'turn/start'));
      harness.notify('item/agentMessage/delta', { itemId: 'message-1', delta: 'hello ' });
      harness.notify('item/agentMessage/delta', { itemId: 'message-1', delta: 'world' });
      harness.notify('item/completed', { item: { type: 'agentMessage', id: 'message-1', text: 'hello world' } });
      harness.complete();
      await run;
      assert.equal(harness.calls[0].method, resumed ? 'thread/resume' : 'thread/start');
      assert.equal(harness.calls[0].params.sandbox, permissionMode === 'bypassPermissions' ? 'danger-full-access' : 'workspace-write');
      assert.equal(harness.calls[0].params.approvalPolicy, permissionMode === 'default' ? 'on-request' : 'never');
      const started = harness.calls.find((call) => call.method === 'turn/start')!;
      assert.equal(typeof started.params.clientUserMessageId, 'string');
      assert.equal(started.params.input[0].text, 'Please analyze the attached image(s).');
      assert.equal(started.params.input[1].type, 'localImage');
      const textRows = messages.filter((message) => message.role === 'assistant');
      assert.deepEqual(textRows.map((message) => message.id), ['message-1', 'message-1', 'message-1']);
      assert.equal(textRows.at(-1)?.content, 'hello world');
      assert.ok(messages.some((message) => message.kind === 'complete' && message.success));
    });
  }
}

test('steering uses the same connection and expected turn, deduplicates IDs and never interrupts', async (t) => {
  const harness = connectionHarness();
  t.mock.method(codexAppServer, 'withConnection', async (run: ConnectionRun) => run(harness.connection));
  const run = codexRuntime.run('original task', { sessionId: 'steer-session' }, { send() {} }, context);
  await waitFor(() => codexRuntime.getActiveTurnId('steer-session') === 'turn-1');
  const options = { messageId: 'stable-message', expectedTurnId: 'turn-1' };
  assert.equal(await codexRuntime.steer('steer-session', 'supplement', { ...options, expectedThreadId: 'another-thread' }), false);
  assert.equal(await codexRuntime.steer('steer-session', 'supplement', { ...options, expectedTurnId: 'old-turn' }), false);
  assert.deepEqual(await Promise.all([codexRuntime.steer('steer-session', 'supplement', options), codexRuntime.steer('steer-session', 'supplement', options)]), [true, true]);
  const steers = harness.calls.filter((call) => call.method === 'turn/steer');
  assert.equal(steers.length, 1);
  assert.equal(steers[0].params.threadId, 'native-thread');
  assert.equal(steers[0].params.expectedTurnId, 'turn-1');
  assert.equal(steers[0].params.clientUserMessageId, 'stable-message');
  assert.equal(codexRuntime.getActiveTurnId('steer-session'), 'turn-1');
  assert.equal(harness.calls.filter((call) => call.method === 'turn/start').length, 1);
  assert.ok(!harness.calls.some((call) => call.method === 'turn/interrupt'));
  harness.complete();
  await run;
  assert.equal(await codexRuntime.steer('steer-session', 'late', options), false);
});

test('ordinary native user receipts reach chat with stable IDs before history indexing', async (t) => {
  const harness = connectionHarness();
  t.mock.method(codexAppServer, 'withConnection', async (run: ConnectionRun) => run(harness.connection));
  const messages: AnyRecord[] = [];
  const run = codexRuntime.run('original long task', { sessionId: 'receipt-session' }, { send: (message) => messages.push(message as AnyRecord) }, context);
  await waitFor(() => codexRuntime.getActiveTurnId('receipt-session') === 'turn-1');
  const item = { type: 'userMessage', id: 'native-original', content: [{ type: 'text', text: 'original long task' }, { type: 'localImage', path: 'image.png' }] };
  harness.notify('item/started', { item });
  harness.notify('item/completed', { item });
  harness.complete();
  await run;
  const receipts = messages.filter((message) => message.role === 'user');
  assert.deepEqual(receipts.map((message) => message.id), ['native-original', 'native-original']);
  assert.equal(receipts[0].content, 'original long task');
  assert.equal(receipts[0].images[0].path, 'image.png');
});

for (const found of [false, true]) {
  test(`steer timeout checks thread/read and does not resend; receipt found=${found}`, async (t) => {
    const harness = connectionHarness();
    const original = harness.connection.call;
    harness.connection.call = async (method, params) => {
      if (method === 'turn/steer') { harness.calls.push({ method, params: params as AnyRecord }); throw new AppError('timeout', { code: 'CODEX_APP_SERVER_TIMEOUT' }); }
      if (method === 'thread/read') return { thread: { turns: [{ items: found ? [{ clientId: 'stable-id' }] : [] }] } };
      return original(method, params);
    };
    t.mock.method(codexAppServer, 'withConnection', async (run: ConnectionRun) => run(harness.connection));
    const run = codexRuntime.run('task', { sessionId: 'timeout-session' }, { send() {} }, context);
    await waitFor(() => codexRuntime.getActiveTurnId('timeout-session') === 'turn-1');
    const send = () => codexRuntime.steer('timeout-session', 'supplement', { messageId: 'stable-id', expectedTurnId: 'turn-1' });
    if (found) assert.equal(await send(), true);
    else await assert.rejects(send(), (error: AnyRecord) => error.code === 'STEER_UNKNOWN');
    if (found) await send(); else await assert.rejects(send());
    assert.equal(harness.calls.filter((call) => call.method === 'turn/steer').length, 1);
    harness.complete();
    await run;
  });
}

for (const method of ['item/commandExecution/requestApproval', 'item/permissions/requestApproval', 'item/tool/requestUserInput']) {
  test(`main chat waits for explicit response to ${method} and preserves the original RPC id`, async (t) => {
    const harness = connectionHarness();
    t.mock.method(codexAppServer, 'withConnection', async (run: ConnectionRun) => run(harness.connection));
    const run = codexRuntime.run('task', { sessionId: 'permission-session' }, { send() {} }, context);
    await waitFor(() => codexRuntime.getActiveTurnId('permission-session') === 'turn-1');
    harness.request('native-rpc-id', method, { permissions: { network: { enabled: true } }, questions: [{ id: 'question-id', question: 'Choice?', options: [{ label: 'A' }] }] });
    assert.equal(harness.responses.length, 0);
    const requests = codexRuntime.permissions.listPending('permission-session') as AnyRecord[];
    assert.equal(requests.length, 1);
    assert.equal(requests[0].context.rememberable, false);
    codexRuntime.permissions.resolve(requests[0].requestId, { allow: false });
    await run;
    assert.equal(harness.responses[0].id, 'native-rpc-id');
    if (method === 'item/permissions/requestApproval') assert.deepEqual(harness.responses[0].result, { permissions: {}, scope: 'turn' });
    else if (method === 'item/tool/requestUserInput') assert.deepEqual(harness.responses[0].result, { answers: { 'question-id': { answers: [] } } });
    else assert.deepEqual(harness.responses[0].result, { decision: 'decline' });
  });
}

test('native resolution retires a blocking RPC without replying again', async (t) => {
  const harness = connectionHarness();
  t.mock.method(codexAppServer, 'withConnection', async (run: ConnectionRun) => run(harness.connection));
  const messages: AnyRecord[] = [];
  const run = codexRuntime.run('task', { sessionId: 'native-resolution-session' }, { send: (message) => messages.push(message as AnyRecord) }, context);
  await waitFor(() => codexRuntime.getActiveTurnId('native-resolution-session') === 'turn-1');
  harness.request(73, 'item/tool/requestUserInput', { questions: [{ id: 'q', question: 'Choice?', options: [] }] });
  const prompts = codexRuntime.permissions.listPending('native-resolution-session') as AnyRecord[];
  assert.equal(prompts.length, 1);
  harness.notify('serverRequest/resolved', { requestId: 73 });
  assert.equal(codexRuntime.permissions.listPending('native-resolution-session').length, 0);
  codexRuntime.permissions.resolve(prompts[0].requestId, { allow: true });
  assert.equal(harness.responses.length, 0);
  assert.ok(messages.some((message) => message.kind === 'permission_cancelled'));
  harness.complete();
  await run;
});

test('empty blocking questions receive an empty answer immediately', async (t) => {
  const harness = connectionHarness();
  t.mock.method(codexAppServer, 'withConnection', async (run: ConnectionRun) => run(harness.connection));
  const run = codexRuntime.run('task', { sessionId: 'empty-question-session' }, { send() {} }, context);
  await waitFor(() => codexRuntime.getActiveTurnId('empty-question-session') === 'turn-1');
  harness.request('empty-rpc', 'item/tool/requestUserInput', { questions: [] });
  await run;
  assert.deepEqual(harness.responses, [{ id: 'empty-rpc', result: { answers: {} } }]);
  assert.equal(codexRuntime.permissions.listPending('empty-question-session').length, 0);
});

test('retry notifications do not end the turn and a final failure appears once', async (t) => {
  const harness = connectionHarness();
  t.mock.method(codexAppServer, 'withConnection', async (run: ConnectionRun) => run(harness.connection));
  const messages: AnyRecord[] = [];
  const run = codexRuntime.run('task', { sessionId: 'retry-session' }, { send: (message) => messages.push(message as AnyRecord) }, context);
  await waitFor(() => codexRuntime.getActiveTurnId('retry-session') === 'turn-1');
  harness.notify('error', { willRetry: true, error: { message: 'temporary network failure' } });
  assert.equal(messages.filter((message) => message.kind === 'error').length, 0);
  assert.equal(codexRuntime.getActiveTurnId('retry-session'), 'turn-1');
  harness.notify('error', { willRetry: false, error: { message: 'final network failure' } });
  harness.notify('turn/completed', { turn: { id: 'turn-1', status: 'failed', error: { message: 'final network failure' } } });
  await run;
  assert.equal(messages.filter((message) => message.kind === 'error').length, 1);
  assert.ok(messages.some((message) => message.kind === 'complete' && !message.success));
});

test('idle answer precondition rejects a changed native thread before starting', async (t) => {
  let connections = 0;
  t.mock.method(codexAppServer, 'withConnection', async () => { connections++; });
  let rejected: unknown;
  await codexRuntime.run('answer', { sessionId: 'changed-session', expectedThreadId: 'previous-thread', onTurnRejected: (error: unknown) => { rejected = error; } }, { send() {} }, context);
  assert.equal(connections, 0);
  assert.ok(rejected instanceof AppError && rejected.code === 'QUESTION_THREAD_CHANGED');
});

for (const duringStart of [false, true]) {
  test(`abort releases only unsent answers (turn/start dispatched=${duringStart})`, async t => {
    const harness = connectionHarness();
    const sessionId = 'abort-answer';
    const rejected: boolean[] = [];
    const original = harness.connection.call.bind(harness.connection);
    t.mock.method(harness.connection, 'call', async (method: string, params: unknown) => {
      if (method === (duringStart ? 'turn/start' : 'thread/resume')) {
        assert.equal(codexRuntime.abort(sessionId), true);
        throw new Error('connection closed');
      }
      return original(method, params);
    });
    t.mock.method(codexAppServer, 'withConnection', async (run: ConnectionRun) => run(harness.connection));
    await codexRuntime.run('answer', {
      sessionId, expectedThreadId: 'native-thread',
      onTurnRejected: (_error: unknown, attempted: boolean) => rejected.push(attempted),
    }, { send() {} }, context);
    assert.deepEqual(rejected, duringStart ? [] : [false]);
  });
}

test('active question checks current native history before steering', async t => {
  const harness = connectionHarness();
  const original = harness.connection.call.bind(harness.connection);
  t.mock.method(harness.connection, 'call', async (method: string, params: unknown) => {
    if (method === 'thread/read') {
      assert.deepEqual(params, { threadId: 'native-thread', includeTurns: true });
      return { thread: { id: 'native-thread', turns: [] } };
    }
    return original(method, params);
  });
  t.mock.method(codexAppServer, 'withConnection', async (run: ConnectionRun) => run(harness.connection));
  const sessionId = 'active-rewind';
  const run = codexRuntime.run('task', { sessionId }, { send() {} }, context);
  try {
    await waitFor(() => codexRuntime.getActiveTurnId(sessionId) === 'turn-1');
    await assert.rejects(codexRuntime.steer(sessionId, 'answer', {
      messageId: 'submission', expectedTurnId: 'turn-1',
      verifyQuestionHistory: (thread: AnyRecord) => {
        assert.deepEqual(thread.turns, []);
        throw new Error('retired');
      },
    }), /retired/);
    assert.ok(!harness.calls.some(call => call.method === 'turn/steer'));
  } finally {
    harness.complete();
    await run;
  }
});

test('command previews coalesce bursts, replay independently and preserve final output', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const rows: AnyRecord[] = [];
  const events = createCodexMainEvents('app', 'thread', { send: row => rows.push(row as AnyRecord) }, context);
  const item = { id: 'cmd', type: 'commandExecution', command: 'test', status: 'inProgress' };
  events.notification('item/started', { item });
  const delta = 'x'.repeat(1024);
  for (let i = 0; i < 1000; i++) {
    events.notification('item/commandExecution/outputDelta', { itemId: item.id, delta });
    if (i % 100 === 99) t.mock.timers.tick(100);
  }
  const previews = rows.filter(row => row.kind === 'tool_result');
  assert.equal(previews.length, 10);
  assert.ok(previews.every(row => row.content === delta.repeat(16)));
  events.notification('item/commandExecution/outputDelta', { itemId: item.id, delta: 'end' });
  events.notification('item/completed', { item: { ...item, status: 'completed' } });
  t.mock.timers.tick(100);
  assert.equal(rows.at(-1)?.content, delta.repeat(1000) + 'end');
  assert.ok(Buffer.byteLength(JSON.stringify(rows)) < 2 * 1024 * 1024);
});

test('terminal command output wins over pending previews and disposal cancels timers', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const rows: AnyRecord[] = [];
  const events = createCodexMainEvents('app', 'thread', { send: row => rows.push(row as AnyRecord) }, context);
  for (const id of ['first', 'second']) {
    const item = { id, type: 'commandExecution', command: 'test', status: 'inProgress' };
    events.notification('item/started', { item });
    events.notification('item/commandExecution/outputDelta', { itemId: id, delta: 'preview' });
    if (id === 'first') events.notification('item/completed', { item: { ...item, status: 'failed', aggregatedOutput: 'final' } });
  }
  events.dispose();
  t.mock.timers.tick(100);
  const results = rows.filter(row => row.kind === 'tool_result');
  assert.deepEqual(results.map(row => [row.content, row.isError]), [['final', true]]);
});

test('old connection resolution and cleanup cannot decline a successor with reused RPC ids', () => {
  const first = connectionHarness();
  const second = connectionHarness();
  const attach = (harness: ReturnType<typeof connectionHarness>) =>
    attachCodexPermissions(harness.connection, 'same-session', 'native-thread', { send() {} });
  const stopFirst = attach(first);
  const stopSecond = attach(second);
  try {
    for (const harness of [first, second]) {
      harness.request(1, 'item/commandExecution/requestApproval', { command: 'test' });
    }
    first.notify('serverRequest/resolved', { requestId: 1 });
    second.request(2, 'item/commandExecution/requestApproval', { command: 'next' });
    stopFirst();
    assert.equal(second.responses.length, 0);
    const prompts = codexRuntime.permissions.listPending('same-session') as AnyRecord[];
    assert.equal(prompts.length, 2);
    for (const prompt of prompts) codexRuntime.permissions.resolve(prompt.requestId, { allow: true });
    assert.deepEqual(second.responses.map(row => row.id), [1, 2]);
  } finally {
    stopFirst();
    stopSecond();
  }
});

test('live plans and memory citations use the same projection as history', () => {
  const rows: AnyRecord[] = [];
  const events = createCodexMainEvents('app', 'thread', { send: row => rows.push(row as AnyRecord) }, context);
  events.notification('item/agentMessage/delta', { itemId: 'plan', delta: '<proposed_plan>Steps</proposed_plan>' });
  assert.equal(rows[0].toolName, 'ExitPlanMode');
  assert.deepEqual(rows[0].toolInput, { plan: 'Steps' });
  const text = 'Done\n<oai-mem-citation><citation_entries>MEMORY.md:1|note=[context]</citation_entries></oai-mem-citation>';
  events.notification('item/completed', { item: { id: 'reply', type: 'agentMessage', text } });
  assert.equal(rows[1].content, 'Done');
  assert.deepEqual(rows[1].memoryCitations, [{ source: 'MEMORY.md:1', note: 'context' }]);
});
