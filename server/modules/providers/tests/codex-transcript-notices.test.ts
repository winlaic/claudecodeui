import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { projectCodexItem, projectStoredCodexItem } from '@/modules/providers/list/codex/codex-item.projector.js';
import { CodexMessageProjector } from '@/modules/providers/list/codex/codex-message.projector.js';
import { createCodexMainEvents } from '@/modules/providers/list/codex/codex-main-events.js';
import type { AnyRecord, ProviderRuntimeContext } from '@/shared/index.js';

const context = { sessionId: 'session', threadId: 'thread', turnId: 'turn', timestamp: '2026-12-19T08:00:00Z' };

test('live image snapshots and refreshed/forked history share a durable asset and the source turn', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'native-image-'));
  const source = path.join(directory, 'preview.png');
  const item = { type: 'imageView' as const, id: randomUUID(), path: pathToFileURL(source).href };
  let resolveImage!: (value: AnyRecord) => void;
  const arrived = new Promise<AnyRecord>(resolve => { resolveImage = resolve; });
  const notices: AnyRecord[] = [];
  const events = createCodexMainEvents('session', 'thread', { send: row => {
    const message = row as AnyRecord;
    notices.push(message);
    if (message.notificationType === 'image_view' && message.images[0].assetFilename) resolveImage(message);
  } }, {} as ProviderRuntimeContext);
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(source, 'recorded pixels');
  events.notification('item/completed', { turnId: 'source-turn', item });
  assert.equal(notices[0].nativeItemId, item.id);
  events.notification('turn/started', { turn: { id: 'next-turn' } });
  const live = await arrived;
  const image = live.images[0];
  t.after(() => rm(image.path, { force: true }));
  assert.ok(image.assetFilename);
  assert.equal(live.turnId, 'source-turn');
  await rm(source);
  const [history] = await projectStoredCodexItem(item, context);
  const [fork] = await projectStoredCodexItem(item, { ...context, threadId: 'fork' });
  assert.deepEqual(history.images, live.images);
  assert.deepEqual(fork.images, live.images);
  assert.equal(await readFile(image.path, 'utf8'), 'recorded pixels');
});

test('native image views retain their source and semantic identity for history and live projection', () => {
  for (const itemPhase of [undefined, 'started', 'completed'] as const) {
    const [row] = projectCodexItem({ type: 'imageView', id: 'view', path: '/tmp/preview.png' }, { ...context, itemPhase });
    assert.equal(row.kind, 'task_notification');
    assert.equal(row.notificationType, 'image_view');
    assert.equal(row.status, 'completed');
    assert.deepEqual(row.images, [{ path: '/tmp/preview.png' }]);
    assert.equal(row.nativeItemId, 'view');
    assert.equal(row.turnId, context.turnId);
    assert.equal(row.providerMetadata?.itemType, 'imageView');
  }
});

test('native and legacy compactions project to the same completed boundary', () => {
  const [native] = projectCodexItem({ type: 'contextCompaction', id: 'compact' }, context);
  const [legacy] = new CodexMessageProjector().normalizeHistoryEntry({ type: 'status_note', uuid: 'compact',
    timestamp: context.timestamp, content: 'Context compacted', compact: { phase: 'done' } }, context.sessionId);
  for (const row of [native, legacy]) {
    assert.equal(row.kind, 'text');
    assert.equal(row.role, 'assistant');
    assert.equal(row.content, '');
    assert.deepEqual(row.compact, { phase: 'done' });
  }
  const [running] = projectCodexItem({ type: 'contextCompaction', id: 'compact' }, { ...context, itemPhase: 'started' });
  assert.deepEqual(running.compact, { phase: 'running' });
});

test('ordinary legacy status notes remain ordinary notifications', () => {
  const [row] = new CodexMessageProjector().normalizeHistoryEntry({ type: 'status_note', content: 'Turn interrupted' }, 'session');
  assert.equal(row.kind, 'task_notification');
  assert.equal(row.summary, 'Turn interrupted');
  assert.equal(row.compact, undefined);
});
