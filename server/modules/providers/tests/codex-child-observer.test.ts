import assert from 'node:assert/strict';
import test from 'node:test';

import { codexChildObserver } from '@/modules/providers/list/codex/codex-child-observer.service.js';
import { attachCodexPermissions, codexPermissionGateway } from '@/modules/providers/list/codex/codex-main-permissions.js';
import type { AnyRecord, CodexAppServerConnection, ProviderRuntimeContext } from '@/shared/index.js';

test('child output, background pins and approval responses stay scoped to the spawning task and source epoch', async () => {
  const notifications = new Set<(method: string, value: unknown) => void>();
  const requests = new Set<(id: number | string, method: string, value: unknown) => void>(); const exits = new Set<() => void>();
  const messages: AnyRecord[] = []; const responses: Array<{ id: string | number; value: unknown }> = []; let pins = 0; let version = 2;
  const connection: CodexAppServerConnection = {
    async call(method) { if (method === 'thread/resume') return { thread: { id: 'child', historyMode: 'paginated', status: { type: 'idle' } } }; return { data: [], nextCursor: null }; },
    onNotification(handler) { notifications.add(handler); return () => notifications.delete(handler); }, onRequest(handler) { requests.add(handler); return () => requests.delete(handler); }, onExit(handler) { const stop = () => handler('closed'); exits.add(stop); return () => exits.delete(stop); },
    respond(id, value) { responses.push({ id, value }); }, reject(id, value) { responses.push({ id, value }); }, retain() { pins++; return () => { pins--; }; },
  };
  const context: ProviderRuntimeContext = { historyVersion: 2, resolveProviderSessionId: () => 'root', resolveResumeModel: async () => undefined, getProviderModels: async () => ({ OPTIONS: [], DEFAULT: '' }), normalizeMessage: () => [], isProviderInstalled: async () => true };
  const writer = { send: (value: unknown) => messages.push(value as AnyRecord) };
  const stopRootPermissions = attachCodexPermissions(connection, 'child-app', 'root', writer);
  codexChildObserver.attach(connection, 'child-app', 'root', 'child', 'spawn_child', 'root-turn', writer, context, () => version);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const notify = (method: string, value: AnyRecord) => { for (const listener of notifications) listener(method, { threadId: 'child', ...value }); };
  notify('turn/started', { turn: { id: 'child-turn' } });
  notify('item/completed', { turnId: 'child-turn', item: { type: 'agentMessage', id: 'child-prose', text: 'Child output' } });
  assert.equal(messages.find((event) => event.id === 'child-prose')!.parentToolUseId, 'spawn_child');
  assert.equal(messages.find((event) => event.id === 'child-prose')!.historyVersion, 2);
  for (const willRetry of [true, false]) {
    notify('error', { turnId: 'child-turn', willRetry, error: { message: 'Child failure' } });
    const failure = messages.at(-1)!;
    assert.equal(failure.kind, willRetry ? 'status' : 'error');
    assert.ok(typeof failure.id === 'string' && failure.id.length > 0);
    assert.ok(Number.isFinite(Date.parse(failure.timestamp)));
    assert.equal(failure.provider, 'codex');
    assert.equal(failure.parentToolUseId, 'spawn_child');
    assert.equal(failure.content, 'Child failure');
  }
  for (const request of requests) request('approval-id', 'item/commandExecution/requestApproval', { threadId: 'child', turnId: 'child-turn', command: 'read files' });
  const approval = codexPermissionGateway.listPending('child-app') as AnyRecord[]; assert.equal(approval.length, 1);
  stopRootPermissions(); assert.equal(codexPermissionGateway.listPending('child-app').length, 1, 'disposing root subscription cannot cancel child approvals');
  version = 3; codexPermissionGateway.resolve(approval[0].requestId, { allow: true });
  assert.deepEqual(responses.at(-1), { id: 'approval-id', value: { decision: 'decline' } });
  notify('item/started', { turnId: 'child-turn', item: { type: 'commandExecution', id: 'background', processId: 'process', command: 'sleep', cwd: '.', status: 'inProgress', aggregatedOutput: '' } });
  notify('turn/completed', { turn: { id: 'child-turn', status: 'completed' } });
  assert.equal(pins, 1, 'child background command outlives its main turn');
  assert.equal(codexChildObserver.backgroundWork(connection, 'root')[0].taskId, 'process:child:process');
  assert.equal(messages.some((event) => event.kind === 'complete'), false, 'child completion never completes the parent turn');
  for (const exit of exits) exit(); assert.equal(pins, 0);
});

test('child follow-ups preserve old turn epochs and background pins, and stopped hydration cannot revive them', async () => {
  const listeners = new Set<(method: string, value: unknown) => void>();
  const exits = new Set<() => void>(); const requests = new Set<(id: number | string, method: string, value: unknown) => void>();
  const messages: AnyRecord[] = []; const rejected: Array<string | number> = []; let pins = 0; let resumes = 0;
  let finishRead!: (value: unknown) => void;
  const connection: CodexAppServerConnection = {
    async call(method) {
      if (method === 'thread/resume') { resumes++; return { thread: { id: 'reused-child', historyMode: 'paginated', status: { type: 'idle' } } }; }
      return new Promise((resolve) => { finishRead = resolve; });
    },
    onNotification(fn) { listeners.add(fn); return () => listeners.delete(fn); }, onRequest(fn) { requests.add(fn); return () => requests.delete(fn); },
    onExit(fn) { const stop = () => fn('closed'); exits.add(stop); return () => exits.delete(stop); }, respond() {}, reject(id) { rejected.push(id); },
    retain() { pins++; let done = false; return () => { assert.equal(done, false, 'each lease is released once'); done = true; pins--; }; },
  };
  const context: ProviderRuntimeContext = { historyVersion: 2, resolveProviderSessionId: () => 'root', resolveResumeModel: async () => undefined, getProviderModels: async () => ({ OPTIONS: [], DEFAULT: '' }), normalizeMessage: () => [], isProviderInstalled: async () => true };
  const writer = { send: (value: unknown) => messages.push(value as AnyRecord) }; let version = 2;
  const attach = (turn: string, epoch: number, tool: 'spawnAgent' | 'followupTask' | 'wait' = 'followupTask') => codexChildObserver.attach(connection, 'reuse-app', 'root', 'reused-child', `spawn_${turn}`, turn, writer, { ...context, historyVersion: epoch }, () => version, tool);
  const notify = (method: string, event: AnyRecord) => { for (const fn of listeners) fn(method, { threadId: 'reused-child', ...event }); };
  attach('first', 2, 'spawnAgent'); await new Promise((resolve) => setTimeout(resolve, 0));
  notify('turn/started', { turn: { id: 'old-child-turn' } });
  notify('item/started', { turnId: 'old-child-turn', item: { type: 'commandExecution', id: 'bg-old', processId: 'bg', command: 'sleep', status: 'inProgress', aggregatedOutput: '' } });
  version = 3; attach('second', 3); attach('ignored-wait', 9, 'wait');
  notify('turn/completed', { turn: { id: 'old-child-turn', status: 'completed' } });
  assert.equal(pins, 1, 'rebind cannot release the old background command');
  notify('turn/started', { turn: { id: 'new-child-turn' } });
  notify('item/completed', { turnId: 'new-child-turn', item: { type: 'agentMessage', id: 'new-prose', text: 'new output' } });
  notify('item/commandExecution/outputDelta', { turnId: 'old-child-turn', itemId: 'bg-old', delta: 'late old output' });
  const fresh = messages.find((event) => event.id === 'new-prose')!;
  assert.equal(fresh.historyVersion, 3); assert.equal(fresh.parentToolUseId, 'spawn_second');
  const old = messages.filter((event) => event.nativeItemId === 'bg-old').at(-1)!;
  assert.equal(old.historyVersion, 2); assert.equal(old.parentToolUseId, 'spawn_first');
  notify('turn/completed', { turn: { id: 'old-child-turn', status: 'completed' } });
  assert.equal(pins, 2, 'late completion cannot release the active new turn');
  for (const fn of requests) fn('old-approval', 'item/commandExecution/requestApproval', { threadId: 'reused-child', turnId: 'old-child-turn' });
  assert.deepEqual(rejected, ['old-approval']);
  notify('turn/completed', { turn: { id: 'new-child-turn', status: 'completed' } });
  assert.equal(pins, 1); assert.equal(resumes, 1, 'follow-up does not restart or override a child');
  for (const stop of exits) stop(); assert.equal(pins, 0);
  finishRead({ data: [{ turnId: 'old-child-turn', item: { type: 'commandExecution', id: 'stale', processId: 'stale', command: 'sleep', status: 'inProgress' } }], nextCursor: null });
  await new Promise((resolve) => setTimeout(resolve, 0)); assert.equal(pins, 0);
  assert.equal(messages.some((event) => event.nativeItemId === 'stale'), false);
});

test('old transport resolution and teardown cannot decline a replacement connection approval', () => {
  function open() {
    let request!: Parameters<CodexAppServerConnection['onRequest']>[0];
    let notify!: Parameters<CodexAppServerConnection['onNotification']>[0];
    const replies: unknown[] = [];
    const stop = attachCodexPermissions({
      onRequest(handler) { request = handler; return () => {}; },
      onNotification(handler) { notify = handler; return () => {}; },
      respond(_id, value) { replies.push(value); },
    } as CodexAppServerConnection, 'same', 'thread', { send() {} });
    return { request, notify, replies, stop };
  }
  const old = open();
  const current = open();
  try {
    current.request(1, 'item/commandExecution/requestApproval', { threadId: 'thread', turnId: 'new' });
    old.notify('serverRequest/resolved', { threadId: 'thread', requestId: 1 });
    old.stop();
    assert.deepEqual(current.replies, []);
    const [prompt] = codexPermissionGateway.listPending('same') as AnyRecord[];
    codexPermissionGateway.resolve(prompt.requestId, { allow: true });
    assert.deepEqual(current.replies, [{ decision: 'accept' }]);
  } finally { current.stop(); }
});
