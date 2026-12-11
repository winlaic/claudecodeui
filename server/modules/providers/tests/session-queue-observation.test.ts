import assert from 'node:assert/strict';
import test from 'node:test';

import { sessionsDb } from '@/modules/database/index.js';
import { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';
import { sessionMetadataService } from '@/modules/providers/services/session-metadata.service.js';
import { sessionQueueService } from '@/modules/providers/services/session-queue.service.js';
import { sessionQueueRunsService } from '@/modules/providers/services/session-queue-runs.service.js';

test('queue observation restores durable intent and refreshes idle sessions without scanning all historical conversations', async (t) => {
  let restores = 0; let scans = 0; let polls = 0; let idle!: (id: string) => void;
  const reads: string[] = [];
  t.mock.method(sessionQueueService, 'restorePending', () => { restores++; });
  t.mock.method(sessionsDb, 'getAllSessions', () => { scans++; return []; });
  t.mock.method(globalThis, 'setInterval', () => { polls++; return { unref() {} }; });
  t.mock.method(sessionExecutionService, 'onIdle', (callback: (id: string) => void) => { idle = callback; return () => {}; });
  t.mock.method(sessionExecutionService, 'isBusy', () => false);
  t.mock.method(sessionsDb, 'getSessionById', () => ({ provider: 'codex', provider_session_id: 'native-a' }));
  t.mock.method(sessionMetadataService, 'read', async (id: string) => { reads.push(id); return { active: false, archived: false }; });
  t.mock.method(sessionQueueService, 'list', async () => ({ queuedInputs: [] }));
  t.after(() => sessionQueueRunsService.stopObservation());
  sessionQueueRunsService.startObservation();
  assert.equal(restores, 1); assert.equal(scans, 0); assert.equal(polls, 0);
  idle('session-a'); await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(reads, ['session-a']);
});
