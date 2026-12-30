import { fireEvent, render, screen, within } from '@testing-library/react';
import { isInaccessible } from '@testing-library/dom';
import { beforeEach, expect, test, vi } from 'vitest';

import { ComposerTranscriptOverlay } from '@/modules/chat/composer/ComposerTranscriptOverlay';
import { clearQuestionVisibility } from '@/modules/chat/hooks/useQuestionVisibility';
import type { AsyncQuestionMessage } from '@/shared/types';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key }) }));

const question = (id: string, count = 1): AsyncQuestionMessage => ({ sessionId: 'session', threadId: 'thread', messageId: id,
  status: 'pending', createdAt: id === 'older' ? '2026-12-16T00:00:00Z' : '2026-12-16T00:00:01Z',
  questions: Array.from({ length: count }, (_, index) => ({ id: `${id}-${index}`, question: `${id}-${index}`, options: [] })) });
const overlay = (questions: AsyncQuestionMessage[], showJump = false, sessionId = 'session') =>
  <ComposerTranscriptOverlay key={sessionId} questions={questions} showJump={showJump} onJump={vi.fn()}
    sendMessage={vi.fn()} boundSessionId={sessionId} isConnected />;
const card = (id: string) => document.querySelector<HTMLElement>(`[data-question-id="${id}"]`)!;
beforeEach(() => { localStorage.clear(); clearQuestionVisibility(); });

test('counts unanswered question items, including submitting groups, and omits retired requests', () => {
  render(overlay([question('older', 2), { ...question('latest'), status: 'submitting' },
    { ...question('answered', 4), status: 'answered' }, { ...question('revoked', 5), status: 'revoked' }]));
  const toggle = screen.getByRole('button', { name: /Hide unanswered/ });
  expect(toggle.textContent).toBe('3');
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
});

test('hides the whole stack while preserving answers, card disclosure and the composer draft', () => {
  const questions = [question('older'), question('latest')];
  render(<><input aria-label="Chat draft" defaultValue="Keep my draft" />{overlay(questions)}</>);
  const latest = within(card('latest'));
  fireEvent.click(latest.getByRole('button', { name: 'Collapse' }));
  fireEvent.click(latest.getByRole('button', { name: 'Expand' }));
  const answer = latest.getByRole('textbox');
  fireEvent.change(answer, { target: { value: 'Keep my answer' } });
  fireEvent.click(screen.getByRole('button', { name: /Hide unanswered/ }));
  expect(isInaccessible(card('latest'))).toBe(true);
  expect(card('latest').dataset.expansionMode).toBe('expanded');
  expect(document.contains(answer)).toBe(true);
  expect((screen.getByRole('textbox', { name: 'Chat draft' }) as HTMLInputElement).value).toBe('Keep my draft');
  fireEvent.click(screen.getByRole('button', { name: /Show unanswered/ }));
  expect(latest.getByRole('textbox')).toBe(answer);
  expect((answer as HTMLInputElement).value).toBe('Keep my answer');
  expect(within(card('older')).queryByRole('textbox')).toBeNull();
});

test('new requests update the count while the stack remains hidden until explicitly shown', () => {
  const view = render(overlay([question('older')]));
  fireEvent.click(screen.getByRole('button', { name: /Hide unanswered/ }));
  view.rerender(overlay([question('older'), question('latest', 2)]));
  expect(screen.getByRole('button', { name: /Show unanswered/ }).textContent).toBe('3');
  expect(isInaccessible(card('latest'))).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /Show unanswered/ }));
  expect(isInaccessible(within(card('latest')).getByRole('textbox'))).toBe(false);
});

test('removes the visibility control after all pending requests are retired', () => {
  const view = render(overlay([question('latest')]));
  fireEvent.click(screen.getByRole('button', { name: /Hide unanswered/ }));
  view.rerender(overlay([{ ...question('latest'), status: 'answered' }]));
  expect(screen.queryByRole('button')).toBeNull();
});

test('the jump action remains available when questions are hidden or absent', () => {
  const onJump = vi.fn();
  const props = { showJump: true, onJump, sendMessage: vi.fn(), boundSessionId: 'session', isConnected: true };
  const view = render(<ComposerTranscriptOverlay {...props} questions={[question('latest')]} />);
  fireEvent.click(screen.getByRole('button', { name: /Hide unanswered/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Scroll to bottom' }));
  expect(onJump).toHaveBeenCalledOnce();
  view.rerender(<ComposerTranscriptOverlay {...props} questions={[]} />);
  expect(screen.getAllByRole('button')).toHaveLength(1);
});

test('a different conversation starts with its own visible question stack', () => {
  const view = render(overlay([question('latest')]));
  fireEvent.click(screen.getByRole('button', { name: /Hide unanswered/ }));
  view.rerender(overlay([{ ...question('latest'), sessionId: 'other' }], false, 'other'));
  expect(screen.getByRole('button', { name: /Hide unanswered/ })).toBeTruthy();
  expect(isInaccessible(within(card('latest')).getByRole('textbox'))).toBe(false);
});

test('returning to a conversation restores its temporary visibility and disclosure', () => {
  const group = { ...question('remember'), sessionId: 'remember-A' };
  const view = render(overlay([group], false, group.sessionId));
  fireEvent.click(screen.getByRole('button', { name: 'Collapse' }));
  fireEvent.click(screen.getByRole('button', { name: /Hide unanswered/ }));
  view.rerender(overlay([{ ...group, sessionId: 'remember-B' }], false, 'remember-B'));
  expect(screen.getByRole('textbox')).toBeTruthy();
  view.rerender(overlay([group], false, group.sessionId));
  expect(isInaccessible(card('remember'))).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /Show unanswered/ }));
  expect(screen.getByRole('button', { name: 'Expand' })).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
});
