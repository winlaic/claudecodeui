import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, sessionsDb } from '@/modules/database/index.js';
import { createCodexMainEvents } from '@/modules/providers/list/codex/codex-main-events.js';
import { CodexSessionsProvider, parseCodexPatch } from '@/modules/providers/list/codex/codex-sessions.provider.js';
import type { AnyRecord, ProviderRuntimeContext } from '@/shared/index.js';
import { unifiedDiffToTexts } from '@/shared/index.js';

const updateDiff = 'diff --git a/test.txt b/test.txt\nindex 123..456 100644\n--- a/test.txt\n+++ b/test.txt\n@@ -1,3 +1,3 @@\n context\n-before\n+after\n tail\n';
const changes = [
  { path: '/project/test.txt', kind: { type: 'update', move_path: null }, diff: updateDiff },
  { path: '/project/added.txt', kind: { type: 'add' }, diff: 'new file' },
  { path: '/project/removed.txt', kind: { type: 'delete' }, diff: 'old file' },
];
const sessions = new CodexSessionsProvider();
const context = { normalizeMessage: (raw, id) => sessions.normalizeMessage(raw, id) } as ProviderRuntimeContext;

for (const [name, diff, expected] of [
  ['Git headers', updateDiff, { oldText: 'context\nbefore\ntail', newText: 'context\nafter\ntail' }],
  ['multiple hunks', '@@ -1 +1 @@\n-one\n+two\n@@ -10 +10 @@\n-three\n+four\n', { oldText: 'one\nthree', newText: 'two\nfour' }],
  ['no newline marker', '@@ -1 +1 @@\n-before\n\\ No newline at end of file\n+after\n\\ No newline at end of file\n', { oldText: 'before', newText: 'after' }],
  ['header-like content', '@@ -1 +1 @@\n----literal\n++++literal\n', { oldText: '---literal', newText: '+++literal' }],
  ['whole-file body', '+first\n+\n+last\n', { oldText: '', newText: 'first\n\nlast' }],
] as const) {
  test(`Codex diff reconstruction handles ${name}`, () => assert.deepEqual(unifiedDiffToTexts(diff), expected));
}

test('native file changes update the same live cards and pair terminal results', () => {
  const emitted: AnyRecord[] = [];
  const events = createCodexMainEvents('app', 'thread', { send: (row) => emitted.push(row as AnyRecord) }, context);
  events.notification('item/started', { item: { id: 'patch', type: 'fileChange', status: 'inProgress', changes: changes.map((change) => ({ ...change, diff: '' })) } });
  const started = emitted.splice(0);
  assert.equal(started.length, 3);
  events.notification('item/fileChange/patchUpdated', { itemId: 'patch', changes });
  const updated = emitted.splice(0);
  assert.deepEqual(updated.map((row) => row.id), started.map((row) => row.id));
  assert.equal(updated[0].toolInput.old_string, 'context\nbefore\ntail');
  assert.equal(updated[0].toolInput.new_string, 'context\nafter\ntail');
  assert.equal(updated[1].toolName, 'Write');
  assert.equal(updated[1].toolInput.content, 'new file');
  assert.equal(updated[2].toolInput.old_string, 'old file');
  assert.equal(updated[2].toolInput.new_string, '');
  assert.equal(updated[2].toolInput.deleted, true);
  events.notification('item/completed', { item: { id: 'patch', type: 'fileChange', status: 'completed', changes } });
  assert.deepEqual(emitted.filter((row) => row.kind === 'tool_use').map((row) => row.id), started.map((row) => row.id));
  assert.equal(emitted.filter((row) => row.kind === 'tool_result').length, 3);
  assert.ok(emitted.filter((row) => row.kind === 'tool_result').every((row) => row.isError === false));
});

for (const status of ['failed', 'declined']) {
  test(`native ${status} file changes retain the diff and mark results as errors`, () => {
    const output = sessions.normalizeMessage({ type: 'item', itemType: 'file_change', itemId: 'failure', status, changes }, 'app');
    assert.equal(output.filter((row) => row.kind === 'tool_result').length, 3);
    assert.ok(output.filter((row) => row.kind === 'tool_result').every((row) => row.isError));
    assert.equal((output[0].toolInput as AnyRecord).new_string, 'context\nafter\ntail');
  });
}

test('history patch reconstruction uses the same before/after text as live items', () => {
  const patch = parseCodexPatch('*** Begin Patch\n*** Update File: /project/test.txt\n@@\n context\n-before\n+after\n tail\n*** End Patch\n');
  assert.equal(patch.length, 1);
  const live = sessions.normalizeMessage({ type: 'item', itemType: 'file_change', itemId: 'patch', status: 'in_progress', changes: changes.slice(0, 1) }, 'app');
  assert.equal((live[0].toolInput as AnyRecord).old_string, patch[0].oldText);
  assert.equal((live[0].toolInput as AnyRecord).new_string, patch[0].newText);
});

test('native whole-file changes preserve diff-like text and trailing newlines literally', () => {
  const content = '+literal addition\n-literal deletion\n@@ literal header\n trailing space \n';
  const live = sessions.normalizeMessage({ type: 'item', itemType: 'file_change', itemId: 'literal', status: 'in_progress', changes: [
    { path: '/project/add.txt', kind: 'add', diff: content },
    { path: '/project/delete.txt', kind: 'delete', diff: content },
  ] }, 'app');
  assert.equal((live[0].toolInput as AnyRecord).content, content);
  assert.equal((live[1].toolInput as AnyRecord).old_string, content);
  assert.equal((live[1].toolInput as AnyRecord).new_string, '');
});

test('history keeps authoritative native add/delete content and the Write renderer field', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'codex-native-content-'));
  const previous = process.env.DATABASE_PATH;
  const content = '+literal\n-literal\n@@ literal\n';
  closeConnection();
  process.env.DATABASE_PATH = path.join(root, 'auth.db');
  await initializeDatabase();
  try {
    const file = path.join(root, 'rollout-content.jsonl');
    await writeFile(file, JSON.stringify({ type: 'event_msg', payload: { type: 'patch_apply_end', call_id: 'content-patch', success: true, changes: {
      '/project/add.txt': { type: 'add', content }, '/project/delete.txt': { type: 'delete', content },
    } } }) + '\n');
    sessionsDb.createSession('content', 'codex', root, 'Content fixture', undefined, undefined, file);
    const history = await sessions.fetchHistory('content');
    const tools = history.messages.filter(row => row.kind === 'tool_use');
    assert.equal(tools.length, 2);
    const live = sessions.normalizeMessage({ type: 'item', itemType: 'file_change', itemId: 'content-patch', status: 'completed',
      changes: [{ path: '/project/add.txt', kind: 'add', diff: content }, { path: '/project/delete.txt', kind: 'delete', diff: content }],
    }, 'content');
    for (const kind of ['tool_use', 'tool_result']) {
      assert.deepEqual(live.filter(row => row.kind === kind).map(row => row.toolId), tools.map(row => row.toolId));
    }
    const inputs = new Map(tools.map(row => {
      const input = JSON.parse(String(row.toolInput)) as AnyRecord;
      return [input.file_path, input];
    }));
    assert.equal(inputs.get('/project/add.txt')?.content, content);
    assert.equal(inputs.get('/project/delete.txt')?.old_string, content);
    assert.ok(tools.every(row => row.toolResult?.isError === false));
  } finally {
    closeConnection();
    if (previous === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previous;
    await rm(root, { recursive: true, force: true });
  }
});
