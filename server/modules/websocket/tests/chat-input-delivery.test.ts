import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, before, test } from 'node:test';

import { closeConnection, initializeDatabase, sessionsDb } from '@/modules/database/index.js';
import { createChatInputDeliveryCoordinator, submitChatInputTurn } from '@/modules/websocket/services/chat-input-delivery.service.js';
import { chatRunRegistry } from '@/modules/websocket/services/chat-run-registry.service.js';
import type { ChatTurnDispatchResult } from '@/shared/index.js';

const SESSION = 'input-delivery-session';
let temporary: string;
const previousDatabase = process.env.DATABASE_PATH;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), 'input-delivery-'));
  closeConnection(); process.env.DATABASE_PATH = path.join(temporary, 'auth.db');
  await initializeDatabase(); sessionsDb.createAppSession(SESSION, 'codex', temporary);
});
afterEach(() => chatRunRegistry.clearAll());
after(async () => {
  closeConnection();
  if (previousDatabase === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = previousDatabase;
  await rm(temporary, { recursive: true, force: true });
});
const startRun = () => chatRunRegistry.startRun({ appSessionId: SESSION, provider: 'codex', providerSessionId: 'thread', connection: null, userId: 1 })!;
function input(overrides: Partial<Parameters<ReturnType<typeof createChatInputDeliveryCoordinator>['deliver']>[0]> = {}) {
  return { sessionId: SESSION, messageId: 'stable-input', reconcile: false,
    hasInput: async () => false, steer: async () => true, start: async () => ({ started: true, error: null }), ...overrides };
}

test('an idle session sends through ordinary admission without attempting an ended turn', async () => {
  const calls: string[] = [];
  const result = await createChatInputDeliveryCoordinator().deliver(input({
    steer: async () => { calls.push('steer'); return true; }, start: async () => { calls.push('send'); return { started: true, error: null }; },
  }));
  assert.equal(result, 'accepted'); assert.deepEqual(calls, ['send']);
});

test('a turn that completes during rejection is followed by an ordinary send', async () => {
  startRun(); const calls: string[] = [];
  const result = await createChatInputDeliveryCoordinator().deliver(input({ steer: async () => {
    calls.push('steer'); chatRunRegistry.completeRun(SESSION, { exitCode: 0 }); return false;
  }, start: async () => { calls.push('send'); return { started: true, error: null }; } }));
  assert.equal(result, 'accepted'); assert.deepEqual(calls, ['steer', 'send']);
});

test('native readiness after rejection triggers another steer without a timer', async () => {
  const run = startRun(); let attempts = 0; let first!: () => void;
  const attempted = new Promise<void>(resolve => { first = resolve; });
  const delivery = createChatInputDeliveryCoordinator().deliver(input({ steer: async () => { attempts++; first(); return attempts === 2; },
    start: async () => { throw new Error('A new turn must not be started'); } }));
  await attempted;
  run.writer.send({ kind: 'status', text: 'Working', turnId: 'next-turn' });
  assert.equal(await delivery, 'accepted'); assert.equal(attempts, 2);
});

test('an admission race with a newly running turn returns to steering', async () => {
  const calls: string[] = [];
  const result = await createChatInputDeliveryCoordinator().deliver(input({ start: async () => {
    calls.push('admit'); startRun(); return { started: false, error: 'busy', deferred: true, errorCode: 'SESSION_BUSY' };
  }, steer: async () => { calls.push('steer'); return true; } }));
  assert.equal(result, 'accepted'); assert.deepEqual(calls, ['admit', 'steer']);
});

test('concurrent copies of the same input share a single native submission', async () => {
  startRun(); const coordinator = createChatInputDeliveryCoordinator(); let attempts = 0;
  const request = input({ steer: async () => { attempts++; return true; } });
  assert.deepEqual(await Promise.all([coordinator.deliver(request), coordinator.deliver(request)]), ['accepted', 'accepted']);
  assert.equal(attempts, 1);
});

test('a confirmed receipt retires replay without another steer or turn', async () => {
  startRun();
  assert.equal(await createChatInputDeliveryCoordinator().deliver(input({ reconcile: true, hasInput: async () => true,
    steer: async () => { throw new Error('Already received'); }, start: async () => { throw new Error('Already received'); } })), 'delivered');
});

test('an idle fallback also checks the receipt before starting another turn', async () => {
  assert.equal(await createChatInputDeliveryCoordinator().deliver(input({ hasInput: async () => true,
    start: async () => { throw new Error('Already received'); } })), 'delivered');
});

test('unsupported receipt recovery keeps the input uncertain instead of duplicating it', async () => {
  await assert.rejects(createChatInputDeliveryCoordinator().deliver(input({ reconcile: true, hasInput: async () => null,
    start: async () => { throw new Error('Unsafe resend'); } })), (error: { code: string }) => error.code === 'STEER_UNKNOWN');
});

test('an unresolved history operation is a real failure rather than an endless admission retry', async () => {
  await assert.rejects(createChatInputDeliveryCoordinator().deliver(input({ start: async () => ({ started: false, error: 'history unresolved',
    deferred: true, errorCode: 'HISTORY_OPERATION_UNRESOLVED' }) })), (error: { code: string }) => error.code === 'HISTORY_OPERATION_UNRESOLVED');
});

test('native acceptance releases delivery ordering before the full model response completes', async () => {
  let accept!: () => void; let finish!: (result: ChatTurnDispatchResult) => void;
  const completion = new Promise<ChatTurnDispatchResult>(resolve => { finish = resolve; });
  const submitted = submitChatInputTurn(callbacks => { accept = callbacks.onTurnAccepted; return completion; });
  accept(); assert.deepEqual(await submitted, { started: true, error: null });
  finish({ started: true, error: null });
});
