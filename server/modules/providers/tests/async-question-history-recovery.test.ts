import assert from 'node:assert/strict';
import test from 'node:test';

import { AsyncQuestionHistoryRecovery } from '@/modules/providers/services/async-question-history-recovery.service.js';

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test('question repair runs in the background once per source snapshot and shares overlapping requests', async () => {
  let fingerprint = 'version-1'; let scans = 0; let publishes = 0; let finish!: (success: boolean) => void;
  let result = new Promise<boolean>((resolve) => { finish = resolve; });
  const recovery = new AsyncQuestionHistoryRecovery(async () => ({ fingerprint }), async () => { scans++; return result; }, () => { publishes++; });
  recovery.schedule('session-a'); recovery.schedule('session-a');
  await flush(); assert.equal(scans, 1); assert.equal(publishes, 0);
  finish(true); await flush();
  recovery.schedule('session-a'); await flush();
  assert.equal(scans, 1, 'an unrepaired old question must not cause a full scan on every page');
  assert.equal(publishes, 1);
  fingerprint = 'version-2'; result = Promise.resolve(true);
  recovery.schedule('session-a'); await flush();
  assert.equal(scans, 2); assert.equal(publishes, 2);
});

test('failed repair does not establish a checkpoint or publish guessed question state', async () => {
  let success = false; let scans = 0; let publishes = 0;
  const recovery = new AsyncQuestionHistoryRecovery(async () => ({ fingerprint: 'unchanged-file' }), async () => { scans++; return success; }, () => { publishes++; });
  recovery.schedule('session-a'); await flush();
  success = true; recovery.schedule('session-a'); await flush();
  assert.equal(scans, 2); assert.equal(publishes, 1);
});
