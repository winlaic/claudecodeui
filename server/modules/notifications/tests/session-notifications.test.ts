import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, notificationPreferencesDb, projectsDb, sessionsDb, userDb } from '@/modules/database/index.js';
import { buildNotificationPayload, createNotificationEvent, notifyRunFailed, notifyRunStopped, notifySessionQuestion, notifyUserIfEnabled } from '@/modules/notifications/index.js';
import { connectedClients } from '@/modules/websocket/index.js';

async function fixture(run: (userId: number, frames: Array<Record<string, any>>) => void | Promise<void>): Promise<void> {
  const directory = await mkdtemp(path.resolve('tmp/unified-notification-'));
  const previous = process.env.DATABASE_PATH;
  closeConnection(); process.env.DATABASE_PATH = path.join(directory, 'auth.db'); await initializeDatabase();
  const userId = Number(userDb.createUser('notification-user', 'x').id);
  const frames: Array<Record<string, any>> = [];
  connectedClients.add({ readyState: 1, send: value => { frames.push(JSON.parse(value)); } });
  projectsDb.createProjectPath('/workspace/demo', 'Project A'); sessionsDb.createAppSession('app', 'codex', '/workspace/demo', 'Conversation'); sessionsDb.assignProviderSessionId('app', 'native');
  try { await run(userId, frames); }
  finally { connectedClients.clear(); closeConnection(); if (previous === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = previous; await rm(directory, { recursive: true, force: true }); }
}

test('all channels share authoritative project names, canonical IDs and occurrence tags', async () => fixture((_user, _frames) => {
  const event = createNotificationEvent({ provider: 'codex', sessionId: 'native', kind: 'stop', code: 'run.stopped' });
  const payload = buildNotificationPayload(event);
  assert.equal(payload.title, 'Project A'); assert.equal(payload.data.sessionId, 'app'); assert.equal(payload.data.notice?.sessionName, 'Conversation');
  assert.equal(payload.data.notice?.id, event.id); assert.equal(payload.data.tag, `cloudcli:${event.id}`); assert.equal(payload.body, 'Conversation\nAgent finished');
}));
test('rapid completions, stops and failures remain separate occurrences', async () => fixture(async (userId, frames) => {
  for (let run = 0; run < 2; run++) notifyRunStopped({ userId, provider: 'codex', sessionId: 'app' });
  notifyRunStopped({ userId, provider: 'codex', sessionId: 'app', stopReason: 'aborted' });
  notifyRunFailed({ userId, provider: 'codex', sessionId: 'app', error: 'Failure details remain in chat' });
  await Promise.resolve();
  assert.deepEqual(frames.map(frame => frame.notice.event), ['finished', 'finished', 'stopped', 'failed']);
  assert.equal(new Set(frames.map(frame => frame.notice.id)).size, 4);
}));
test('one repeated question occurrence is delivered once and answered questions are silent', async () => fixture(async (userId, frames) => {
  const message = { sessionId: 'app', threadId: 'native', messageId: 'question', status: 'pending' as const, questions: [], createdAt: new Date().toISOString() };
  notifySessionQuestion(userId, message); notifySessionQuestion(userId, message); notifySessionQuestion(userId, { ...message, status: 'answered' });
  await Promise.resolve();
  assert.equal(frames.length, 1); assert.equal(frames[0].notice.event, 'question');
}));
test('all three filters are enforced before live or background delivery', async () => fixture(async (userId, frames) => {
  notificationPreferencesDb.updatePreferences(userId, { channels: { inApp: true }, events: { actionRequired: false, stop: false, error: true } });
  notifyRunStopped({ userId, provider: 'codex', sessionId: 'app' });
  notifyUserIfEnabled({ userId, event: createNotificationEvent({ provider: 'codex', sessionId: 'app', kind: 'action_required', code: 'permission.required' }) });
  notifyRunFailed({ userId, provider: 'codex', sessionId: 'app', error: 'failed' });
  await Promise.resolve();
  assert.deepEqual(frames.map(frame => frame.notice.event), ['failed']);
}));

test('realtime cards and Web Push receive exactly the same notice identity and content', async t => {
  // @ts-ignore -- dependency has no bundled declaration; delivery is observed through its public method.
  const { default: webPush } = await import('web-push');
  const { pushSubscriptionsDb } = await import('@/modules/database/index.js');
  const pushes: Array<Record<string, any>> = [];
  t.mock.method(webPush, 'sendNotification', async (_subscription: unknown, payload: string) => { pushes.push(JSON.parse(payload)); });
  await fixture(async (userId, frames) => {
    notificationPreferencesDb.updatePreferences(userId, { channels: { browser: true, webPush: true } });
    pushSubscriptionsDb.saveSubscription(userId, 'https://push.example.test/subscription', 'key', 'auth');
    notifyRunFailed({ userId, provider: 'codex', sessionId: 'app', error: 'details' });
    await Promise.resolve();
    assert.equal(pushes.length, 1); assert.deepEqual(pushes[0].data.notice, frames[0].notice);
    assert.equal(pushes[0].title, 'Project A'); assert.equal(pushes[0].body, 'Conversation\nRun failed');
  });
});

test('provider completion returns without querying notification preferences or session metadata', async t => fixture(async (userId, frames) => {
  const readPreferences = notificationPreferencesDb.getPreferences;
  let queries = 0;
  t.mock.method(notificationPreferencesDb, 'getPreferences', (id: number) => { queries++; return readPreferences(id); });
  notifyRunStopped({ userId, provider: 'codex', sessionId: 'app' });
  assert.equal(queries, 0); assert.equal(frames.length, 0);
  await Promise.resolve();
  assert.equal(queries, 1); assert.equal(frames[0].notice.event, 'finished');
}));
