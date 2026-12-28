import assert from 'node:assert/strict';

import { render, screen } from '@testing-library/react';
import { test } from 'vitest';

import '@/modules/i18n';
import MessageComponent from '@/modules/chat/transcript/MessageComponent';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';

test('separates a plain question reply recorded as adjacent assistant and user messages', () => {
  render(<UiPreferencesProvider>
    <MessageComponent
      message={{ id: 'question', type: 'assistant', content: 'Which approach?', timestamp: '2026-12-22T00:00:00Z' }}
      prevMessage={null} createDiff={() => []} provider="codex"
    />
    <MessageComponent
      message={{ id: 'answer', type: 'user', content: 'Which approach?\nA with revision', timestamp: '2026-12-22T00:00:01Z' }}
      prevMessage={{ id: 'question', type: 'assistant', content: 'Which approach?', timestamp: '2026-12-22T00:00:00Z' }}
      createDiff={() => []} provider="codex"
    />
  </UiPreferencesProvider>);

  assert.ok(screen.getAllByText('Which approach?').length >= 2);
  assert.ok(screen.getByText('A with revision'));
  const answerBubble = document.querySelector('.transcript-user-bubble');
  assert.ok(answerBubble);
  assert.equal(answerBubble.querySelector('.rounded-xl'), null);
  assert.ok(answerBubble.parentElement?.querySelector('.transcript-question-card'));
});
