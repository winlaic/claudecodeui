import assert from 'node:assert/strict';
import test from 'node:test';

import { createCodexMainEvents } from '@/modules/providers/list/codex/codex-main-events.js';
import { chatRunRegistry } from '@/modules/websocket/index.js';
import type { NormalizedMessage, ProviderRuntimeContext } from '@/shared/index.js';

function stream(sessionId: string) {
  const frames: NormalizedMessage[] = [];
  let bytes = 0;
  const run = chatRunRegistry.startRun({
    appSessionId: sessionId, provider: 'codex', providerSessionId: 'thread', userId: null,
    connection: { readyState: 1, send(payload: string) {
      bytes += Buffer.byteLength(payload);
      frames.push(JSON.parse(payload));
    } },
  })!;
  const events = createCodexMainEvents(sessionId, 'thread', run.writer, {} as ProviderRuntimeContext);
  return { run, frames, bytes: () => bytes, notify: events.notification };
}

for (const method of ['agentMessage/delta', 'reasoning/textDelta', 'reasoning/summaryTextDelta', 'plan/delta', 'commandExecution/outputDelta']) {
  test('linear delivery and compact replay for ' + method, () => {
    const { run, frames, bytes, notify } = stream(method);
    const command = method.startsWith('commandExecution');
    if (command) notify('item/started', { turnId: 'turn', item: { id: 'id', type: 'commandExecution', command: 'test', status: 'inProgress' } });
    const push = () => notify('item/' + method, { turnId: 'turn', itemId: 'id', delta: 'a'.repeat(32) });
    for (let i = 0; i < 512; i++) push();
    const half = bytes();
    for (let i = 0; i < 512; i++) push();
    assert.ok(bytes() < half * 2.1);
    assert.equal(frames.filter(frame => frame.itemDelta).length, 1024);
    assert.equal(run.events.length, command ? 2 : 1);
    const [snapshot] = chatRunRegistry.replayEvents(method, 500);
    assert.ok(!snapshot.itemDelta);
    assert.equal(snapshot.content ?? (snapshot.toolInput as { plan: string }).plan, 'a'.repeat(32768));
  });
}

test('large command previews are bounded, UTF-8 safe and survive null completion', () => {
  const { run, frames, notify } = stream('bounded-command');
  const item = { id: 'cmd', type: 'commandExecution', command: 'test', status: 'inProgress', aggregatedOutput: null };
  notify('item/started', { turnId: 'turn', item });
  notify('item/commandExecution/outputDelta', { turnId: 'turn', itemId: 'cmd', delta: '测'.repeat(3 * 1024 * 1024) });
  notify('item/completed', { turnId: 'turn', item: { ...item, status: 'completed' } });
  const output = frames.at(-1)!.content!;
  assert.ok(Buffer.byteLength(output) < 66000);
  assert.ok(!output.includes('�'));
  assert.match(output, /output truncated/);
  assert.equal(run.events.at(-1)?.content, output);
  assert.equal(frames.filter(frame => frame.toolResult).length, 0);
  assert.equal(run.events.length, 2);
});

test('the replay byte budget evicts oldest data and keeps the prior preview on oversized replacement', () => {
  const { run } = stream('budget');
  const item = { kind: 'text', role: 'assistant', provider: 'codex', id: 'item', nativeItemId: 'item' };
  for (let i = 0; i < 9; i++) run.writer.send({ ...item, id: String(i), nativeItemId: String(i), content: 'a'.repeat(1024 * 1024) });
  assert.ok(run.replayBytes <= 8 * 1024 * 1024);
  assert.ok(run.evictedThrough > 0);
  run.writer.send({ ...item, content: 'preview' });
  run.writer.send({ ...item, content: 'x'.repeat(9 * 1024 * 1024) });
  assert.equal(run.events.at(-1)?.content, 'preview');
});
