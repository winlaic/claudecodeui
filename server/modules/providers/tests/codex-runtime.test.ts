import assert from 'node:assert/strict';
import test from 'node:test';

import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { codexRuntime } from '@/modules/providers/list/codex/codex-runtime.provider.js';
import { CodexSessionsProvider } from '@/modules/providers/list/codex/codex-sessions.provider.js';
import type { AnyRecord, CodexAppServerConnection, ProviderRuntimeContext } from '@/shared/index.js';
import { AppError } from '@/shared/index.js';

const context: ProviderRuntimeContext = {
  resolveProviderSessionId: (id) => id ? 'native-thread' : null,
  resolveResumeModel: async () => 'test-model',
  getProviderModels: async () => ({ OPTIONS: [], DEFAULT: 'test-model' }),
  normalizeMessage: (raw, sessionId) => new CodexSessionsProvider().normalizeMessage(raw, sessionId),
  isProviderInstalled: async () => true,
};
type ConnectionRun = (connection: CodexAppServerConnection) => Promise<unknown>;

for (const method of ['thread/resume', 'turn/start']) {
  test(`a native ${method} refusal cannot be mistaken for accepted user input`, async (t) => {
    const harness = connectionHarness();
    const original = harness.connection.call;
    harness.connection.call = async (requested, params) => {
      if (requested === method) throw new AppError('thread native-thread already has an active writer', {
        code: 'CODEX_APP_SERVER_ERROR', details: { method, outcome: 'rejected' },
      });
      return original(requested, params);
    };
    t.mock.method(codexAppServer, 'withConnection', async (run: ConnectionRun) => run(harness.connection));
    let attempted: boolean | undefined;
    await codexRuntime.run('not delivered', { sessionId: `refused-${method}`, messageId: 'input',
      onTurnRejected: (_error: unknown, mayHaveBeenAccepted: boolean) => { attempted = mayHaveBeenAccepted; },
    }, { send() {} }, context);
    assert.equal(attempted, false);
    assert.ok(!harness.calls.some(call => call.method === 'turn/steer'));
  });
}

function connectionHarness() {
  const calls: Array<{ method: string; params: AnyRecord }> = [];
  const responses: Array<{ id: string | number; result: unknown }> = [];
  const notifications = new Set<(method: string, params: unknown) => void>();
  const requests = new Set<(id: string | number, method: string, params: unknown) => void>();
  const notify = (method: string, params: AnyRecord) => { for (const handler of notifications) handler(method, { threadId: 'native-thread', ...((method.startsWith('item/') || method === 'error' || method === 'thread/tokenUsage/updated') ? { turnId: 'turn-1' } : {}), ...params }); };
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
    for (const handler of requests) handler(id, method, { threadId: 'native-thread', turnId: 'turn-1', ...params });
  } };
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('Timed out waiting for runtime');
}

test('a stale browser turn id still delivers to the currently active native turn', async (t) => {
  const harness = connectionHarness();
  t.mock.method(codexAppServer, 'withConnection', async (run: ConnectionRun) => run(harness.connection));
  const run = codexRuntime.run('original task', { sessionId: 'stale-steer-regression' }, { send() {} }, context);
  await waitFor(() => codexRuntime.getActiveTurnId('stale-steer-regression') === 'turn-1');
  try {
    const accepted = await codexRuntime.steer('stale-steer-regression', 'continue this instruction', { messageId: 'stale-steer-input', expectedTurnId: 'previous-turn' });
    console.log(JSON.stringify({ event: 'stale-steer-baseline', suppliedTurn: 'previous-turn', activeTurn: codexRuntime.getActiveTurnId('stale-steer-regression'), accepted,
      attempts: harness.calls.filter(call => call.method === 'turn/steer').map(call => call.params.expectedTurnId) }));
    assert.equal(accepted, true);
    assert.equal(harness.calls.find(call => call.method === 'turn/steer')?.params.expectedTurnId, 'turn-1');
  } finally { harness.complete(); await run; }
});

test('a native turn transition during steering retries the next available turn with the same input id', async (t) => {
  const harness = connectionHarness();
  const original = harness.connection.call;
  harness.connection.call = async (method, raw) => {
    const params = raw as AnyRecord;
    if (method === 'turn/steer') {
      harness.calls.push({ method, params });
      if (params.expectedTurnId === 'turn-1') {
        harness.notify('turn/started', { turn: { id: 'turn-2' } });
        throw new AppError('Turn precondition failed', { code: 'CODEX_APP_SERVER_ERROR' });
      }
      return { turnId: 'turn-2' };
    }
    if (method === 'thread/items/list') return { data: [], nextCursor: null };
    if (method === 'thread/read') return { thread: { id: 'native-thread', status: { type: 'active' } } };
    if (method === 'thread/turns/list') return { data: [{ id: 'turn-2', status: 'inProgress' }], nextCursor: null };
    return original(method, raw);
  };
  t.mock.method(codexAppServer, 'withConnection', async (run: ConnectionRun) => run(harness.connection));
  const run = codexRuntime.run('original task', { sessionId: 'transition-steer-regression' }, { send() {} }, context);
  await waitFor(() => codexRuntime.getActiveTurnId('transition-steer-regression') === 'turn-1');
  try {
    const accepted = await codexRuntime.steer('transition-steer-regression', 'continue across the transition', { messageId: 'transition-steer-input', expectedTurnId: 'turn-1' });
    const attempts = harness.calls.filter(call => call.method === 'turn/steer');
    console.log(JSON.stringify({ event: 'transition-steer-baseline', accepted, turns: attempts.map(call => call.params.expectedTurnId) }));
    assert.equal(accepted, true);
    assert.deepEqual(attempts.map(call => call.params.expectedTurnId), ['turn-1', 'turn-2']);
    assert.ok(attempts.every(call => call.params.clientUserMessageId === 'transition-steer-input'));
  } finally { harness.complete(); harness.notify('turn/completed', { turn: { id: 'turn-2', status: 'completed' } }); await run; }
});

test('a definitive native rejection waits for readiness instead of reporting a turn race as failure', async (t) => {
  const harness = connectionHarness();
  const original = harness.connection.call;
  harness.connection.call = async (method, raw) => {
    if (method === 'turn/steer') throw new AppError('Turn precondition failed', { code: 'CODEX_APP_SERVER_ERROR' });
    if (method === 'thread/items/list') return { data: [], nextCursor: null };
    if (method === 'thread/read') return { thread: { status: { type: 'active' } } };
    if (method === 'thread/turns/list') return { data: [{ id: 'turn-1', status: 'inProgress' }], nextCursor: null };
    return original(method, raw);
  };
  t.mock.method(codexAppServer, 'withConnection', async (run: ConnectionRun) => run(harness.connection));
  const run = codexRuntime.run('original task', { sessionId: 'readiness-session' }, { send() {} }, context);
  await waitFor(() => codexRuntime.getActiveTurnId('readiness-session') === 'turn-1');
  try {
    assert.equal(await codexRuntime.steer('readiness-session', 'continue when ready', { messageId: 'readiness-input' }), false);
  } finally { harness.complete(); await run; }
});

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

test('a new native thread applies composer approval and plan choices without changing the permission boundary', async (t) => {
  const harness = connectionHarness();
  t.mock.method(codexAppServer, 'withConnection', async (run: ConnectionRun) => run(harness.connection));
  const run = codexRuntime.run('Plan this task', { sessionId: 'new-app-session', permissionMode: 'default',
    nativeSessionSettings: { approvalPolicy: 'untrusted', approvalsReviewer: 'auto_review', mode: 'plan', serviceTier: 'priority' },
  }, { send() {} }, { ...context, resolveProviderSessionId: () => null });
  await waitFor(() => harness.calls.some((call) => call.method === 'turn/start'));
  const start = harness.calls.find((call) => call.method === 'thread/start')!;
  assert.equal(start.params.approvalPolicy, 'untrusted');
  assert.equal(start.params.sandbox, 'workspace-write');
  assert.equal(start.params.serviceTier, 'priority');
  assert.equal(start.params.approvalsReviewer, 'auto_review');
  const turn = harness.calls.find((call) => call.method === 'turn/start')!;
  assert.deepEqual(turn.params.collaborationMode, { mode: 'plan', settings: { model: 'test-model', reasoning_effort: null, developer_instructions: null } });
  harness.complete(); await run;
});

test('resuming an existing thread preserves its native settings instead of reapplying startup choices', async (t) => {
  const harness = connectionHarness();
  t.mock.method(codexAppServer, 'withConnection', async (run: ConnectionRun) => run(harness.connection));
  const run = codexRuntime.run('Continue', { sessionId: 'existing-app-session', permissionMode: 'default',
    nativeSessionSettings: { approvalPolicy: 'never', mode: 'default' },
  }, { send() {} }, { ...context, applyPermissionMode: false });
  await waitFor(() => harness.calls.some((call) => call.method === 'turn/start'));
  assert.equal(harness.calls.find((call) => call.method === 'thread/resume')!.params.approvalPolicy, undefined);
  assert.equal(harness.calls.find((call) => call.method === 'thread/resume')!.params.approvalsReviewer, undefined);
  assert.equal(harness.calls.find((call) => call.method === 'turn/start')!.params.collaborationMode, undefined);
  harness.complete(); await run;
});

test('invalid initial composer settings fail before creating a native thread', async (t) => {
  const harness = connectionHarness();
  t.mock.method(codexAppServer, 'withConnection', async (run: ConnectionRun) => run(harness.connection));
  const messages: AnyRecord[] = [];
  await codexRuntime.run('Task', { nativeSessionSettings: { mode: 'unknown' } }, { send: (event) => messages.push(event as AnyRecord) }, context);
  assert.equal(harness.calls.length, 0);
  assert.ok(messages.some((event) => event.kind === 'error' && event.content === 'Invalid conversation mode.'));
});

test('steering uses the same connection and expected turn, deduplicates IDs and never interrupts', async (t) => {
  const harness = connectionHarness();
  t.mock.method(codexAppServer, 'withConnection', async (run: ConnectionRun) => run(harness.connection));
  const run = codexRuntime.run('original task', { sessionId: 'steer-session' }, { send() {} }, context);
  await waitFor(() => codexRuntime.getActiveTurnId('steer-session') === 'turn-1');
  const options = { messageId: 'stable-message', expectedTurnId: 'turn-1' };
  assert.equal(await codexRuntime.steer('steer-session', 'supplement', { ...options, expectedThreadId: 'another-thread' }), false);
  assert.equal(await codexRuntime.steer('steer-session', 'supplement', { ...options, expectedTurnId: 'old-turn' }), true);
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
  test(`steer timeout checks paginated native receipts and does not resend; receipt found=${found}`, async (t) => {
    const harness = connectionHarness();
    const original = harness.connection.call;
    harness.connection.call = async (method, params) => {
      if (method === 'turn/steer') { harness.calls.push({ method, params: params as AnyRecord }); throw new AppError('timeout', { code: 'CODEX_APP_SERVER_TIMEOUT' }); }
      if (method === 'thread/items/list') return { data: found ? [{ turnId: 'turn-1', item: { type: 'userMessage', clientId: 'stable-id' } }] : [], nextCursor: null };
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
