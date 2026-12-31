import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, notificationPreferencesDb, sessionNotificationsDb, userDb, getConnection } from '@/modules/database/index.js';
import { notificationHistoryService } from '@/modules/notifications/services/notification-history.service.js';
import type { SessionNotificationNotice } from '@/shared/index.js';

const notice = (id: string): SessionNotificationNotice => ({ id, sessionId: 'conversation', provider: 'codex', projectName: 'Project', sessionName: 'Conversation', event: 'finished' });
async function database(run: (a: number, b: number) => void | Promise<void>) {
  const directory = await mkdtemp(path.resolve('tmp/notification-history-'));
  const previous = process.env.DATABASE_PATH;
  closeConnection(); process.env.DATABASE_PATH = path.join(directory, 'auth.db'); await initializeDatabase();
  const a = Number(userDb.createUser('first', 'x').id), b = Number(userDb.createUser('second', 'x').id);
  try { await run(a, b); }
  finally { closeConnection(); if (previous === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = previous; await rm(directory, { recursive: true, force: true }); }
}
test('history persists through connection restart and each user reads only their own occurrences', async () => database((a, b) => {
  notificationHistoryService.record(a, notice('first'), '2026-12-17T00:00:00Z');
  notificationHistoryService.record(b, notice('second'), '2026-12-17T00:00:01Z');
  closeConnection();
  assert.deepEqual(notificationHistoryService.list(a).notifications.map(item => item.id), ['first']);
  assert.deepEqual(notificationHistoryService.list(b).notifications.map(item => item.id), ['second']);
}));
test('cursor pagination stays stable when a newer occurrence arrives between pages', async () => database((a) => {
  getConnection().transaction(() => { for (let index = 0; index < 7; index++) sessionNotificationsDb.append(a, { ...notice(`notice-${index}`), sessionId: `conversation-${index}` }, new Date().toISOString()); })();
  const first = notificationHistoryService.list(a, 3); assert.equal(first.hasMore, true);
  assert.equal(first.total, 7);
  notificationHistoryService.record(a, notice('newest'), new Date().toISOString());
  const next = notificationHistoryService.list(a, 3, first.nextCursor);
  assert.equal(next.total, 8);
  const last = notificationHistoryService.list(a, 3, next.nextCursor);
  assert.deepEqual([...first.notifications, ...next.notifications, ...last.notifications].map(item => item.id), ['notice-6', 'notice-5', 'notice-4', 'notice-3', 'notice-2', 'notice-1', 'notice-0']);
  assert.equal(last.hasMore, false);
}));
test('reading a result by sequence preserves pending actions, other accounts and newer arrivals', async () => database(async (a, b) => {
  const old = sessionNotificationsDb.append(a, notice('old'), new Date().toISOString());
  sessionNotificationsDb.append(a, { ...notice('question:s:q'), event: 'question' }, new Date().toISOString());
  sessionNotificationsDb.append(a, { ...notice('elsewhere'), sessionId: 'other' }, new Date().toISOString());
  sessionNotificationsDb.append(b, notice('other-user'), new Date().toISOString());
  assert.ok(old);
  assert.equal(notificationHistoryService.list(a).total, 3);
  sessionNotificationsDb.append(a, { ...notice('new'), event: 'failed' }, new Date().toISOString());
  assert.equal(notificationHistoryService.remove(b, old.sequence).removed, false);
  assert.equal(notificationHistoryService.remove(a, old.sequence).removed, true);
  assert.equal(notificationHistoryService.remove(a, old.sequence).removed, false);
  assert.deepEqual(notificationHistoryService.list(a).notifications.map(item => item.id), ['new', 'elsewhere', 'question:s:q']);
  assert.equal(notificationHistoryService.list(b).total, 1);
  notificationHistoryService.resolve('question:s:q');
  await Promise.resolve();
  assert.deepEqual(notificationHistoryService.list(a).notifications.map(item => item.id), ['new', 'elsewhere']);
  assert.equal(sessionNotificationsDb.append(a, notice('old'), new Date().toISOString()), null);
}));
test('coalescing replaces only the same result type and replayed old occurrences cannot replace new results', async () => database(a => {
  notificationHistoryService.record(a, notice('old'), new Date().toISOString());
  notificationHistoryService.record(a, { ...notice('failure'), event: 'failed' }, new Date().toISOString());
  notificationHistoryService.record(a, notice('latest'), new Date().toISOString());
  assert.equal(notificationHistoryService.record(a, notice('old'), new Date().toISOString()), null);
  assert.deepEqual(notificationHistoryService.list(a).notifications.map(item => item.id), ['latest', 'failure']);
}));
test('automatic expansion defaults on and a saved opt-out survives reconnection', async () => database(a => {
  const initial = notificationPreferencesDb.getPreferences(a);
  assert.equal(initial.autoExpand, true);
  notificationPreferencesDb.updatePreferences(a, { ...initial, autoExpand: false });
  closeConnection();
  assert.equal(notificationPreferencesDb.getPreferences(a).autoExpand, false);
}));
test('an immediately resolved request is retracted after its queued creation, without removing independent questions', async () => database(async a => {
  const id = 'permission:conversation:request';
  queueMicrotask(() => notificationHistoryService.record(a, { ...notice(id), event: 'question' }, new Date().toISOString()));
  notificationHistoryService.record(a, { ...notice('question:conversation:other'), event: 'question' }, new Date().toISOString());
  notificationHistoryService.resolveRequest('codex', 'conversation', 'request');
  await Promise.resolve();
  assert.deepEqual(notificationHistoryService.list(a).notifications.map(item => item.id), ['question:conversation:other']);
}));
test('clearing removes content and preserves receipts, while newer notifications and other users remain', async () => database((a, b) => {
  const first = notificationHistoryService.record(a, notice('first'), new Date().toISOString())!;
  notificationHistoryService.record(b, notice('other'), new Date().toISOString());
  const result = notificationHistoryService.clear(a); assert.equal(result.clearedThrough, first.sequence);
  assert.equal(notificationHistoryService.list(a).notifications.length, 0);
  assert.equal(notificationHistoryService.record(a, notice('first'), new Date().toISOString()), null);
  assert.deepEqual(notificationHistoryService.list(b).notifications.map(item => item.id), ['other']);
  const second = notificationHistoryService.record(a, notice('second'), new Date().toISOString())!;
  assert.ok(second.sequence > result.clearedThrough);
  assert.deepEqual(notificationHistoryService.list(a).notifications.map(item => item.id), ['second']);
}));
test('one-card dismissal is idempotent and cannot remove another user occurrence', async () => database((a, b) => {
  const first = notificationHistoryService.record(a, notice('first'), new Date().toISOString())!;
  assert.equal(notificationHistoryService.remove(b, first.sequence).removed, false);
  assert.equal(notificationHistoryService.remove(a, first.sequence).removed, true);
  closeConnection();
  assert.equal(notificationHistoryService.record(a, notice('first'), new Date().toISOString()), null);
}));
