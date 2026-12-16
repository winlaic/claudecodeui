import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';

import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { codexSessionMetadata } from '@/modules/providers/list/codex/codex-session-metadata.provider.js';
import { codexPersistedSettingsReader } from '@/modules/providers/list/codex/codex-persisted-settings.reader.js';
import type { CodexAppServerConnection, ProviderSessionSettings } from '@/shared/index.js';

const reference = { nativeSessionId: 'native-settings', projectPath: '/project' };

async function connectionHarness(t: TestContext) {
  const root = await fs.mkdtemp(path.resolve('tmp/settings-read-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const filePath = path.join(root, 'rollout.jsonl');
  const persisted = (mode: string) => ({ type: 'event_msg', payload: { type: 'thread_settings_applied', thread_id: reference.nativeSessionId,
    thread_settings: { model: 'test-model', reasoning_effort: 'high', approval_policy: 'untrusted', service_tier: 'flex',
      collaboration_mode: { mode }, active_permission_profile: { id: ':workspace' } } } });
  await fs.writeFile(filePath, [
    { type: 'session_meta', payload: { id: reference.nativeSessionId } }, persisted('plan'),
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  const calls: Array<{ method: string; params: unknown }> = [];
  const notifications = new Set<(method: string, params: unknown) => void>();
  const exits = new Set<(reason: string) => void>();
  const thread = { id: reference.nativeSessionId, name: 'Settings', path: filePath, historyMode: 'paginated',
    status: { type: 'idle' }, modelProvider: 'fixture', model: 'test-model', reasoningEffort: 'high' };
  const connection: CodexAppServerConnection = {
    async call(method, params) {
      calls.push({ method, params });
      if (method === 'thread/read') return { thread };
      if (method === 'thread/list') return { data: [], nextCursor: null };
      throw new Error(`Unexpected RPC: ${method}`);
    },
    onNotification(handler) { notifications.add(handler); return () => { notifications.delete(handler); }; },
    onExit(handler) { exits.add(handler); return () => { exits.delete(handler); }; },
    onRequest() { return () => {}; }, respond() {}, reject() {},
  };
  return { connection, calls, filePath, thread,
    saveMode(mode: string) { return fs.appendFile(filePath, JSON.stringify(persisted(mode)) + '\n'); },
    exit() { for (const handler of exits) handler('connection closed'); },
    notify(settings: ProviderSessionSettings) {
      for (const handler of notifications) handler('thread/settings/updated', { threadId: reference.nativeSessionId,
        threadSettings: { ...settings, collaborationMode: { mode: settings.mode }, activePermissionProfile: { id: settings.permissions } } });
    },
  };
}

test('cold metadata reads recover persisted settings without resuming or mutating the native thread', async (t) => {
  const harness = await connectionHarness(t);
  t.mock.method(codexAppServer, 'withConnection', async (run: (connection: CodexAppServerConnection) => Promise<unknown>) => run(harness.connection));
  const metadata = await codexSessionMetadata.read(reference);
  assert.equal(metadata.settings.mode, 'plan');
  assert.equal(metadata.settings.approvalPolicy, 'untrusted');
  assert.equal(metadata.settings.permissions, ':workspace');
  assert.equal(metadata.settingsKnown, true);
  assert.ok(harness.calls.every((call) => call.method === 'thread/read' || call.method === 'thread/list'));
});

test('concurrent cold reads share hydration and warm reads use observed native updates', async (t) => {
  const harness = await connectionHarness(t);
  const read = t.mock.method(codexPersistedSettingsReader, 'read');
  t.mock.method(codexAppServer, 'withConnection', async (run: (connection: CodexAppServerConnection) => Promise<unknown>) => run(harness.connection));
  const metadata = await Promise.all([codexSessionMetadata.read(reference), codexSessionMetadata.read(reference)]);
  assert.ok(metadata.every((entry) => entry.settings.mode === 'plan'));
  assert.equal(read.mock.callCount(), 1);
  harness.notify({ mode: 'default', approvalPolicy: 'never', model: 'test-model', effort: 'high', permissions: ':workspace' });
  assert.equal((await codexSessionMetadata.read(reference)).settings.mode, 'default');
  assert.equal(read.mock.callCount(), 1);
});

test('connection exit invalidates observed settings and a new connection hydrates again', async (t) => {
  let harness = await connectionHarness(t);
  t.mock.method(codexAppServer, 'withConnection', async (run: (connection: CodexAppServerConnection) => Promise<unknown>) => run(harness.connection));
  assert.equal((await codexSessionMetadata.read(reference)).settings.mode, 'plan');
  harness.exit();
  harness = await connectionHarness(t);
  await harness.saveMode('default');
  assert.equal((await codexSessionMetadata.read(reference)).settings.mode, 'default');
  assert.ok(harness.calls.every((call) => call.method === 'thread/read' || call.method === 'thread/list'));
});

test('failed hydration is reported and the next read can retry', async (t) => {
  const harness = await connectionHarness(t);
  const original = codexPersistedSettingsReader.read;
  let failed = false;
  t.mock.method(codexPersistedSettingsReader, 'read', async (filePath: string | null, threadId: string) => {
    if (!failed) { failed = true; throw new Error('Native checkpoint read failed'); }
    return original(filePath, threadId);
  });
  t.mock.method(codexAppServer, 'withConnection', async (run: (connection: CodexAppServerConnection) => Promise<unknown>) => run(harness.connection));
  await assert.rejects(codexSessionMetadata.read(reference), /Native checkpoint read failed/);
  assert.equal((await codexSessionMetadata.read(reference)).settings.mode, 'plan');
});

test('persisted settings refresh after an external update and ignore foreign owners and stale turn contexts', async (t) => {
  const harness = await connectionHarness(t);
  t.mock.method(codexAppServer, 'withConnection', async (run: (connection: CodexAppServerConnection) => Promise<unknown>) => run(harness.connection));
  assert.equal((await codexSessionMetadata.read(reference)).settings.mode, 'plan');
  await harness.saveMode('default');
  await fs.appendFile(harness.filePath, [
    { type: 'turn_context', payload: { collaboration_mode: { mode: 'plan' } } },
    { type: 'event_msg', payload: { type: 'thread_settings_applied', thread_settings: { collaboration_mode: { mode: 'plan' } } } },
    { type: 'event_msg', payload: { type: 'thread_settings_applied', thread_id: 'foreign', thread_settings: { collaboration_mode: { mode: 'plan' } } } },
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  assert.equal((await codexSessionMetadata.read(reference)).settings.mode, 'default');
});

test('older native histories use their own turn context and missing modes remain unknown', async (t) => {
  const harness = await connectionHarness(t);
  await fs.writeFile(harness.filePath, [
    { type: 'session_meta', payload: { id: reference.nativeSessionId } },
    { type: 'turn_context', payload: { model: 'test-model', approval_policy: 'never', collaboration_mode: { mode: 'plan' } } },
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  assert.equal((await codexPersistedSettingsReader.read(harness.filePath, reference.nativeSessionId))?.mode, 'plan');
  await fs.writeFile(harness.filePath, JSON.stringify({ type: 'session_meta', payload: { id: reference.nativeSessionId } }) + '\n');
  assert.equal(await codexPersistedSettingsReader.read(harness.filePath, reference.nativeSessionId), undefined);
});
