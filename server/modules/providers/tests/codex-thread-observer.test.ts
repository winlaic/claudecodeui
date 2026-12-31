import assert from 'node:assert/strict';
import test from 'node:test';

import { codexThreadObserver } from '@/modules/providers/list/codex/codex-thread-observer.service.js';
import type { AnyRecord, CodexAppServerConnection, ProviderRuntimeContext } from '@/shared/index.js';

test('a child reporting to the root cannot capture the next turn or its steered inputs', async () => {
  const handlers = new Set<(method: string, params: unknown) => void>();
  const exits = new Set<() => void>();
  const resumed: string[] = [];
  const messages: AnyRecord[] = [];
  const connection: CodexAppServerConnection = {
    async call(method, params) {
      if (method === 'thread/resume') {
        const { threadId } = params as { threadId: string };
        resumed.push(threadId);
        return { thread: { id: threadId, historyMode: 'paginated', status: { type: 'idle' } } };
      }
      return { data: [], nextCursor: null };
    },
    onNotification(handler) { handlers.add(handler); return () => handlers.delete(handler); },
    onExit(handler) { const stop = () => handler('closed'); exits.add(stop); return () => exits.delete(stop); },
    onRequest: () => () => {}, respond() {}, reject() {},
  };
  const context: ProviderRuntimeContext = { historyVersion: 0, resolveProviderSessionId: () => 'main', resolveResumeModel: async () => undefined,
    getProviderModels: async () => ({ OPTIONS: [], DEFAULT: '' }), normalizeMessage: () => [], isProviderInstalled: async () => true };
  const notify = (threadId: string, method: string, params: AnyRecord) => {
    for (const handler of handlers) handler(method, { threadId, ...params });
  };
  const item = (threadId: string, turnId: string, item: AnyRecord) => notify(threadId, 'item/completed', { turnId, item });
  codexThreadObserver.bind(connection, 'agent-app', 'main', { send: value => messages.push(value as AnyRecord) }, context);
  try {
    notify('main', 'turn/started', { turn: { id: 'first' } });
    item('main', 'first', { type: 'subAgentActivity', id: 'spawn', kind: 'started', agentThreadId: 'child', agentPath: '/root/child' });
    notify('child', 'turn/started', { turn: { id: 'work' } });
    item('child', 'work', { type: 'agentMessage', id: 'child-answer', text: 'Report' });
    item('child', 'work', { type: 'subAgentActivity', id: 'report', kind: 'interacted', agentThreadId: 'main', agentPath: '/root' });
    await new Promise(resolve => setImmediate(resolve));
    notify('child', 'turn/completed', { turn: { id: 'work', status: 'completed' } });
    notify('main', 'turn/completed', { turn: { id: 'first', status: 'completed' } });
    notify('main', 'turn/started', { turn: { id: 'second' } });
    item('main', 'second', { type: 'userMessage', id: 'input', clientId: 'send', content: [{ type: 'text', text: 'Next' }] });
    item('main', 'second', { type: 'agentMessage', id: 'answer', text: 'Working' });
    item('main', 'second', { type: 'userMessage', id: 'extra', clientId: 'steer', content: [{ type: 'text', text: 'More' }] });
    assert.deepEqual(messages.filter(row => row.kind === 'text').map(row => [row.id, row.parentToolUseId]), [
      ['child-answer', 'spawn_child'], ['send', undefined], ['answer', undefined], ['steer', undefined],
    ]);
    assert.deepEqual(resumed, ['child']);
  } finally {
    for (const exit of exits) exit();
  }
});

test('persistent observer pins background work and retains the source epoch for late items', () => {
  const handlers = new Set<(method: string, params: unknown) => void>();
  let exit!: () => void;
  let pins = 0;
  const messages: AnyRecord[] = [];
  const connection: CodexAppServerConnection = { call: async () => ({}), respond() {}, reject() {},
    onNotification(handler) { handlers.add(handler); return () => handlers.delete(handler); },
    onRequest: () => () => {}, onExit(handler) { exit = () => handler('closed'); return () => {}; },
    retain() { pins++; return () => { pins--; }; } };
  const context: ProviderRuntimeContext = { historyVersion: 0, resolveProviderSessionId: () => 'thread', resolveResumeModel: async () => undefined,
    getProviderModels: async () => ({ OPTIONS: [], DEFAULT: '' }), normalizeMessage: () => [], isProviderInstalled: async () => true };
  const writer = { send: (value: unknown) => messages.push(value as AnyRecord) };
  const notify = (method: string, params: AnyRecord) => { for (const listener of handlers) listener(method, { threadId: 'thread', ...params }); };
  codexThreadObserver.bind(connection, 'app', 'thread', writer, context);
  const subscriptions = handlers.size;
  notify('turn/started', { turn: { id: 'old' } });
  notify('item/started', { turnId: 'old', item: { type: 'commandExecution', id: 'command', processId: 'process', command: 'sleep', cwd: '.', status: 'inProgress', aggregatedOutput: '' } });
  notify('turn/completed', { turn: { id: 'old', status: 'completed' } });
  assert.equal(pins, 1, 'command outlives the foreground turn');
  codexThreadObserver.bind(connection, 'app', 'thread', writer, { ...context, historyVersion: 1 });
  assert.equal(handlers.size, subscriptions, 'rebinding must not duplicate notification or permission handlers');
  notify('item/completed', { turnId: 'old', item: { type: 'agentMessage', id: 'late', text: 'old response', delivery: 'normal' } });
  assert.equal(messages.find((event) => event.id === 'late')!.historyVersion, 0);
  notify('item/completed', { turnId: 'old', item: { type: 'commandExecution', id: 'command', processId: 'process', command: 'sleep', cwd: '.', status: 'completed', aggregatedOutput: '' } });
  assert.equal(pins, 0);
  notify('turn/started', { turn: { id: 'new' } });
  notify('item/completed', { turnId: 'new', item: { type: 'agentMessage', id: 'current', text: 'current response', delivery: 'normal' } });
  assert.equal(messages.find((event) => event.id === 'current')!.historyVersion, 1);
  exit(); assert.equal(pins, 0);
});

test('thread token usage and errors retain their source turn version and unknown sources cannot update the latest turn', () => {
  const handlers = new Set<(method: string, value: unknown) => void>(); const messages: AnyRecord[] = [];
  const connection: CodexAppServerConnection = { call: async () => ({}), respond() {}, reject() {}, onRequest: () => () => {}, onExit: () => () => {}, onNotification(handler) { handlers.add(handler); return () => handlers.delete(handler); } };
  const context: ProviderRuntimeContext = { historyVersion: 3, resolveProviderSessionId: () => 'usage-thread', resolveResumeModel: async () => undefined, getProviderModels: async () => ({ OPTIONS: [], DEFAULT: '' }), normalizeMessage: () => [], isProviderInstalled: async () => true };
  codexThreadObserver.bind(connection, 'usage-app', 'usage-thread', { send: (value) => messages.push(value as AnyRecord) }, context);
  const emit = (method: string, params: AnyRecord) => { for (const handler of handlers) handler(method, { threadId: 'usage-thread', ...params }); };
  emit('turn/started', { turn: { id: 'source' } });
  emit('thread/tokenUsage/updated', { turnId: 'source', tokenUsage: {
    total: { totalTokens: 1_046_000_000, inputTokens: 1_045_000_000, outputTokens: 1_000_000 },
    last: { totalTokens: 21, inputTokens: 12, outputTokens: 9, cachedInputTokens: 2, cacheWriteInputTokens: 1, reasoningOutputTokens: 3 },
    modelContextWindow: 1000,
  } });
  assert.equal(messages.find((message) => message.text === 'token_budget')?.tokenBudget.used, 21);
  assert.equal(messages.find((message) => message.text === 'token_budget')?.tokenBudget.cumulativeTokens, 1_046_000_000);
  assert.equal(messages.find((message) => message.text === 'token_budget')?.tokenBudget.cachedInputTokens, 2);
  assert.equal(messages.find((message) => message.text === 'token_budget')?.historyVersion, 3);
  codexThreadObserver.bind(connection, 'usage-app', 'usage-thread', { send: (value) => messages.push(value as AnyRecord) }, { ...context, historyVersion: 4 });
  emit('error', { turnId: 'source', willRetry: false, error: { message: 'old turn failed' } });
  assert.equal(messages.at(-1)!.historyVersion, 3);
  const count = messages.length; emit('thread/tokenUsage/updated', { turnId: 'unknown', tokenUsage: { total: { totalTokens: 99 } } });
  assert.equal(messages.length, count);
});
