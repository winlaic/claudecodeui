import assert from 'node:assert/strict';

import { fireEvent, render, screen } from '@testing-library/react';
import { test, vi } from 'vitest';

import '@/modules/i18n';
import MessageComponent from '@/modules/chat/transcript/MessageComponent';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';

test('renders each question directly above its answer and keeps rewind available from the turn id', () => {
  const onRevert = vi.fn();
  render(<UiPreferencesProvider><MessageComponent
    message={{ id: 'user-1', type: 'user', content: 'Question\nAnswer', timestamp: '2026-12-22T00:00:00Z', turnId: 'turn-stopped', providerMetadata: { questionReplies: [{ question: 'Which approach?', answer: 'A with revision' }] } }}
    prevMessage={null} createDiff={() => []} provider="codex" onRevertFromMessage={onRevert}
  /></UiPreferencesProvider>);

  assert.ok(screen.getByText('Which approach?'));
  assert.ok(screen.getByText('A with revision'));
  assert.ok(screen.getByText('Which approach?').closest('.transcript-question-card')?.classList.contains('lg-glass'));
  assert.equal(screen.queryByText('系统问题'), null);
  fireEvent.click(screen.getByRole('button', { name: /Revert/ }));
  assert.equal(onRevert.mock.calls[0]?.[0].transcriptAnchorId, 'turn-stopped');
});

test('keeps several question and answer pairs in their original order', () => {
  render(<UiPreferencesProvider><MessageComponent
    message={{ id: 'user-2', type: 'user', content: 'First question\nFirst answer\n\nSecond question\nSecond answer', timestamp: '2026-12-22T00:00:00Z',
      providerMetadata: { questionReplies: [{ question: 'First question', answer: 'First answer' }, { question: 'Second question', answer: 'Second answer' }] } }}
    prevMessage={null} createDiff={() => []} provider="codex"
  /></UiPreferencesProvider>);
  const cards = [...document.querySelectorAll('.transcript-question-card')];
  assert.equal(cards.length, 2);
  assert.ok(cards[0].textContent?.includes('First question'));
  assert.ok(cards[1].textContent?.includes('Second question'));
  assert.ok(screen.getByText('First answer'));
  assert.ok(screen.getByText('Second answer'));
});
