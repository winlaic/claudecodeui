import assert from 'node:assert/strict';
import test from 'node:test';

import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { codexSessionMetadata } from '@/modules/providers/list/codex/codex-session-metadata.provider.js';
import { createNativeCodexFixture, waitForNative } from '@/modules/providers/tests/fixtures/codex-native.fixture.js';

test('real native settings survive cold connections and metadata hydration preserves queued inputs', {
  skip: process.env.CODEX_NATIVE_TEST !== '1', timeout: 120_000,
}, async (t) => {
  const fixture = await createNativeCodexFixture();
  t.mock.method(codexAppServer, 'resolveCommand', () => fixture.launch);
  t.after(() => fixture.close());
  console.log('[INFO] Started isolated native settings recovery test', { root: fixture.root });
  let nativeId = '';
  await fixture.run(async (rpc, connection) => {
    const { thread } = await rpc.call('thread/start', { cwd: fixture.project, historyMode: 'paginated', sandbox: 'read-only', approvalPolicy: 'never' });
    nativeId = thread.id;
    const completed = new Set<string>();
    const stop = connection.onNotification((method, raw) => {
      if (method === 'turn/completed') completed.add((raw as { turn: { id: string } }).turn.id);
    });
    try {
      const { turn } = await rpc.call('turn/start', { threadId: nativeId, input: [{ type: 'text', text: 'native-test-settings-seed', text_elements: [] }] });
      await waitForNative(() => completed.has(turn.id));
    } finally { stop(); }
    await rpc.call('thread/settings/update', { threadId: nativeId, approvalPolicy: 'untrusted', approvalsReviewer: 'auto_review', serviceTier: 'priority',
      collaborationMode: { mode: 'plan', settings: { model: 'gpt-5.5', reasoning_effort: 'high', developer_instructions: null } },
    });
  });
  await fixture.restart();
  const reference = { nativeSessionId: nativeId, projectPath: fixture.project };
  const plan = await codexSessionMetadata.read(reference);
  assert.equal(plan.settings.mode, 'plan');
  assert.equal(plan.settings.approvalPolicy, 'untrusted');
  assert.equal(plan.settings.serviceTier, 'priority');
  assert.equal(plan.settings.approvalsReviewer, 'auto_review');
  assert.equal(plan.settings.effort, 'high');
  assert.equal(plan.settingsKnown, true);
  assert.equal(fixture.inputs.length, 1, 'metadata hydration must not submit a model request');
  await codexSessionMetadata.updateSettings(reference, { mode: 'default' });
  await fixture.restart();
  assert.equal((await codexSessionMetadata.read(reference)).settings.mode, 'default');
  await fixture.run((rpc) => rpc.call('thread/archive', { threadId: nativeId }));
  await fixture.restart();
  assert.equal((await codexSessionMetadata.read(reference)).archived, true);
  await fixture.run(async (rpc) => {
    assert.ok((await rpc.call('thread/list', { includedThreadIds: [nativeId], archived: true })).data.some((thread) => thread.id === nativeId));
    await rpc.call('thread/unarchive', { threadId: nativeId });
  });
  await fixture.restart();
  await fixture.run((rpc) => rpc.call('thread/queue/add', { threadId: nativeId, clientUserMessageId: 'settings-queued',
    input: [{ type: 'text', text: 'native-test-settings-queued', text_elements: [] }],
  }));
  await codexSessionMetadata.read(reference);
  await fixture.run(async (rpc) => {
    assert.equal((await rpc.call('thread/queue/list', { threadId: nativeId })).data.length, 1, 'reading metadata must not consume queued input');
  });
  assert.equal(fixture.inputs.length, 1);
  console.log('[INFO] Verified cold Plan/Default recovery, archive state, effective settings and unchanged native queue', { root: fixture.root });
});
