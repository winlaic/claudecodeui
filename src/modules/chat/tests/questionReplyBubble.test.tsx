import assert from 'node:assert/strict';

import { fireEvent, render, screen } from '@testing-library/react';
import { test, vi } from 'vitest';

import '@/modules/i18n';
import MessageComponent from '@/modules/chat/transcript/MessageComponent';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';

test('renders Codex question replies in a dedicated question capsule and keeps rewind available from the turn id', () => {
  const onRevert = vi.fn();
  render(<UiPreferencesProvider><MessageComponent
    message={{ id: 'user-1', type: 'user', content: 'Question\nAnswer', timestamp: '2026-12-22T00:00:00Z', turnId: 'turn-stopped', providerMetadata: { questionReplies: [{ question: 'Which approach?', answer: 'A with revision' }] } }}
    prevMessage={null} createDiff={() => []} provider="codex" onRevertFromMessage={onRevert}
  /></UiPreferencesProvider>);

  assert.ok(screen.getByText('系统问题'));
  assert.ok(screen.getByText('Which approach?'));
  assert.ok(screen.getByText('A with revision'));
  assert.ok(screen.getByText('Which approach?').closest('.transcript-question-card')?.classList.contains('lg-glass'));
  fireEvent.click(screen.getByRole('button', { name: /Revert/ }));
  assert.equal(onRevert.mock.calls[0]?.[0].transcriptAnchorId, 'turn-stopped');
});
