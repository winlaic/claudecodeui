import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, sessionsDb } from '@/modules/database/index.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { codexRuntime } from '@/modules/providers/list/codex/codex-runtime.provider.js';
import { codexSessionMetadata } from '@/modules/providers/list/codex/codex-session-metadata.provider.js';
import { createNativeCodexFixture } from '@/modules/providers/tests/fixtures/codex-native.fixture.js';
import type { AnyRecord, ProviderRuntimeContext } from '@/shared/index.js';

test('native composer choices apply to the first turn and later sends preserve independent settings', { skip: process.env.CODEX_NATIVE_TEST !== '1', timeout: 120_000 }, async (t) => {
  const fixture = await createNativeCodexFixture();
  t.mock.method(codexAppServer, 'resolveCommand', () => fixture.launch);
  const previous = process.env.DATABASE_PATH;
  closeConnection(); process.env.DATABASE_PATH = path.join(fixture.root, 'app.db');
  await initializeDatabase();
  t.after(async () => { await fixture.close(); closeConnection(); if (previous === undefined) delete process.env.DATABASE_PATH; else process.env.DATABASE_PATH = previous; });
  sessionsDb.createAppSession('native-composer', 'codex', fixture.project, 'Composer controls');
  let nativeId: string | null = null;
  const context: ProviderRuntimeContext = {
    resolveProviderSessionId: () => nativeId,
    resolveResumeModel: async () => 'gpt-5.5',
    getProviderModels: async () => ({ OPTIONS: [{ value: 'gpt-5.5', label: 'GPT 5.5', effort: { default: 'medium', values: [{ value: 'medium' }, { value: 'high' }] } }], DEFAULT: 'gpt-5.5' }),
    normalizeMessage: () => [], isProviderInstalled: async () => true,
    applyPermissionMode: false, applyEffortSelection: false, applyModelSelection: false,
  };
  const events: AnyRecord[] = [];
  const writer = { send: (event: unknown) => events.push(event as AnyRecord), setSessionId: (id: string) => { nativeId = id; } };
  await codexRuntime.run('native-test-composer-plan', { sessionId: 'native-composer', cwd: fixture.project, permissionMode: 'default',
    nativeSessionSettings: { mode: 'plan', approvalPolicy: 'untrusted', serviceTier: 'flex' },
  }, writer, context);
  assert.ok(events.some((event) => event.kind === 'complete' && event.exitCode === 0), JSON.stringify(events));
  assert.ok(nativeId);
  const reference = { nativeSessionId: nativeId!, projectPath: fixture.project };
  const initial = await codexSessionMetadata.read(reference);
  assert.equal(initial.lastTurn?.settings.serviceTier, 'flex');
  assert.equal(initial.lastTurn?.settings.mode, 'plan');
  assert.equal(initial.settings.mode, 'plan');
  assert.equal(initial.settings.approvalPolicy, 'untrusted');
  assert.equal(initial.settings.serviceTier, 'flex');
  await codexSessionMetadata.updateSettings(reference, { mode: 'default', approvalPolicy: 'never', effort: 'high', serviceTier: 'flex' });
  events.length = 0;
  await codexRuntime.run('native-test-composer-continue', { sessionId: 'native-composer', cwd: fixture.project, permissionMode: 'default',
    nativeSessionSettings: { mode: 'plan', approvalPolicy: 'on-request' },
  }, writer, context);
  assert.ok(events.some((event) => event.kind === 'complete' && event.exitCode === 0), JSON.stringify(events));
  const resumed = await codexSessionMetadata.read(reference);
  assert.equal(resumed.settings.mode, 'default');
  assert.equal(resumed.settings.approvalPolicy, 'never');
  assert.equal(resumed.settings.effort, 'high');
  assert.equal(resumed.settings.serviceTier, 'flex');
  assert.equal(resumed.settings.permissions, initial.settings.permissions);
  console.log('[INFO] Verified first-turn Plan/approval and preserved native settings with Codex 0.172.0', { root: fixture.root });
});
