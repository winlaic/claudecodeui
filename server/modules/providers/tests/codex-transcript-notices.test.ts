import assert from 'node:assert/strict';
import test from 'node:test';

import { projectCodexItem } from '@/modules/providers/list/codex/codex-item.projector.js';
import { CodexMessageProjector } from '@/modules/providers/list/codex/codex-message.projector.js';

const context = { sessionId: 'session', threadId: 'thread', turnId: 'turn', timestamp: '2026-12-19T08:00:00Z' };

test('native image views retain their source and semantic identity for history and live projection', () => {
  assert.deepEqual(projectCodexItem({ type: 'imageView', id: 'view', path: '/tmp/preview.png' }, { ...context, itemPhase: 'started' }), []);
  for (const itemPhase of [undefined, 'completed'] as const) {
    const [row] = projectCodexItem({ type: 'imageView', id: 'view', path: '/tmp/preview.png' }, { ...context, itemPhase });
    assert.equal(row.kind, 'task_notification');
    assert.equal(row.notificationType, 'image_view');
    assert.equal(row.status, 'completed');
    assert.deepEqual(row.images, [{ path: '/tmp/preview.png', name: 'preview.png', nativeSource: { turnId: 'turn', itemId: 'view' } }]);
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

test('native Codex question replies retain their parsed question metadata for the transcript bubble', () => {
  const questionReplies = [{ questionItemId: 'request-1', question: 'Which option?', answer: 'The first one' }];
  const text = `<send_user_message_question_reply>\n${JSON.stringify(questionReplies)}\n</send_user_message_question_reply>`;
  const [row] = projectCodexItem({ type: 'userMessage', id: 'answer', clientId: null, content: [{ type: 'text', text, text_elements: [] }] }, context);
  assert.deepEqual(row.providerMetadata?.questionReplies, [{ question: 'Which option?', answer: 'The first one' }]);
  assert.equal(row.content, 'Which option?\nThe first one');
});
