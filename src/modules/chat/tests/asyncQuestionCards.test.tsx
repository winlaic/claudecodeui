import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AsyncQuestionCards } from '@/modules/chat/composer/AsyncQuestionCards';
import { codexInteractionsStore } from '@/modules/chat/hooks/useCodexInteractions';
import type { AsyncQuestionMessage } from '@/shared/types';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key }) }));
const message = (options: string[] = ['Recommended', 'Alternative']): AsyncQuestionMessage => ({
  sessionId: 'question-session', threadId: 'native-thread', messageId: 'message-1', createdAt: '2026-12-05T00:00:00Z', status: 'pending',
  questions: [{ id: JSON.stringify(['request_user_input_async', 'message-1', 0]), question: 'Which approach?', options }],
});

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('asynchronous questions beside the real composer controls', () => {
  it.each([
    { routeSessionId: 'next-session', boundSessionId: 'question-session' },
    { routeSessionId: 'next-session', boundSessionId: null },
    { routeSessionId: 'next-session', boundSessionId: 'next-session' },
  ])('preserves answers and refuses a stale question during session navigation: %j', (binding) => {
    const sendMessage = vi.fn();
    const group = message([]);
    const view = render(<AsyncQuestionCards questions={[group]} sendMessage={sendMessage}
      routeSessionId="question-session" boundSessionId="question-session" />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Saved answer for A' } });

    view.rerender(<AsyncQuestionCards questions={[group]} sendMessage={sendMessage} {...binding} />);
    fireEvent.click(screen.getByRole('button', { name: /Submit/ }));
    expect(sendMessage).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox').closest('fieldset')?.disabled).toBe(true);

    view.rerender(<AsyncQuestionCards questions={[group]} sendMessage={sendMessage}
      routeSessionId="question-session" boundSessionId="question-session" />);
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('Saved answer for A');
    fireEvent.click(screen.getByRole('button', { name: /Submit/ }));
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0][0]).toMatchObject({ sessionId: 'question-session', answers: ['Saved answer for A'] });
  });

  it('shows options and an editable input together, preserves focus and sends only after an explicit submit', async () => {
    const sendMessage = vi.fn();
    render(<><input aria-label="Chat draft" defaultValue="existing draft" /><AsyncQuestionCards boundSessionId="question-session" questions={[message()]} sendMessage={sendMessage} /></>);
    const draft = screen.getByLabelText('Chat draft');
    draft.focus();
    await act(async () => { await new Promise((resolve) => requestAnimationFrame(resolve)); });
    expect(document.activeElement).toBe(draft);
    const answer = screen.getByRole('textbox', { name: 'Which approach?' });
    fireEvent.click(screen.getByRole('button', { name: /Recommended/ }));
    expect((answer as HTMLInputElement).value).toBe('Recommended');
    expect(sendMessage).not.toHaveBeenCalled();
    fireEvent.change(answer, { target: { value: 'Recommended with my revision' } });
    fireEvent.keyDown(answer, { key: 'Enter' });
    expect(sendMessage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Submit/ }));
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0][0]).toMatchObject({ type: 'chat.answer-question', sessionId: 'question-session', questionMessageId: 'message-1', answers: ['Recommended with my revision'] });
    expect((draft as HTMLInputElement).value).toBe('existing draft');
    fireEvent.click(screen.getByRole('button', { name: /Submit/ }));
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('supports text-only and multiple questions, collapse, refresh and failed submission without losing answers', async () => {
    const sendMessage = vi.fn();
    const group = message([]);
    group.questions.push({ id: 'second', question: 'Any constraints?', options: [] });
    const view = render(<AsyncQuestionCards boundSessionId="question-session" questions={[group]} sendMessage={sendMessage} />);
    expect(screen.queryByRole('button', { name: /Other/ })).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: 'Which approach?' }), { target: { value: 'My approach' } });
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Any constraints?' }), { target: { value: 'Keep the architecture' } });
    fireEvent.click(screen.getByRole('button', { name: /Answer later/ }));
    expect(screen.queryByRole('textbox')).toBeNull();
    view.unmount();
    const restored = render(<AsyncQuestionCards boundSessionId="question-session" questions={[group]} sendMessage={sendMessage} />);
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('My approach');
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('Keep the architecture');
    fireEvent.click(screen.getByRole('button', { name: /Submit/ }));
    expect(sendMessage.mock.calls[0][0].answers).toEqual(['My approach', 'Keep the architecture']);
    restored.rerender(<AsyncQuestionCards boundSessionId="question-session" questions={[{ ...group, error: 'Network rejected input' }]} sendMessage={sendMessage} />);
    await waitFor(() => expect((screen.getByRole('textbox') as HTMLInputElement).disabled).toBe(false));
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('Keep the architecture');
    restored.rerender(<AsyncQuestionCards boundSessionId="question-session" questions={[{ ...group, status: 'answered' }]} sendMessage={sendMessage} />);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('does not overwrite another tab\'s newer draft when an untouched form receives history updates', () => {
    const group = message([]);
    const view = render(<AsyncQuestionCards boundSessionId="question-session" questions={[group]} sendMessage={vi.fn()} />);
    const key = `codex-question-answers:${group.sessionId}:${group.threadId}:${group.messageId}`;
    localStorage.setItem(key, JSON.stringify(['Newer draft from another tab']));
    view.rerender(<AsyncQuestionCards boundSessionId="question-session" questions={[{ ...group, questions: [...group.questions] }]} sendMessage={vi.fn()} />);
    view.unmount();
    render(<AsyncQuestionCards boundSessionId="question-session" questions={[group]} sendMessage={vi.fn()} />);
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('Newer draft from another tab');
  });

  it('retains answers while disconnected and allows explicit submission after reconnect', () => {
    const sendMessage = vi.fn();
    const group = message([]);
    const view = render(<AsyncQuestionCards boundSessionId="question-session" questions={[group]} sendMessage={sendMessage} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Saved offline answer' } });
    view.rerender(<AsyncQuestionCards boundSessionId="question-session" questions={[group]} sendMessage={sendMessage} isConnected={false} />);
    expect(screen.getByRole('alert').textContent).toContain('Disconnected');
    expect(screen.getByRole('textbox').closest('fieldset')?.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Submit/ }));
    expect(sendMessage).not.toHaveBeenCalled();
    view.rerender(<AsyncQuestionCards boundSessionId="question-session" questions={[group]} sendMessage={sendMessage} />);
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('Saved offline answer');
    fireEvent.click(screen.getByRole('button', { name: /Submit/ }));
    expect(sendMessage.mock.calls[0][0].answers).toEqual(['Saved offline answer']);
  });

  it('does not let stale history revive an answered question or leak another session turn', () => {
    const group = { ...message(), sessionId: 'store-session' };
    codexInteractionsStore.setTurn('store-session', 'turn-1');
    codexInteractionsStore.upsert({ ...group, status: 'answered' });
    codexInteractionsStore.replaceQuestions('store-session', [group]);
    expect(codexInteractionsStore.snapshot('store-session').questions[0].status).toBe('answered');
    expect(codexInteractionsStore.snapshot('other-session').turnId).toBeNull();
  });

  it('hides a retired group across stale history and realtime replay on the same thread', () => {
    const group = { ...message(), sessionId: 'same-thread-rewind' };
    const retired = { ...group, status: 'retired' as const };
    codexInteractionsStore.upsert(group);
    codexInteractionsStore.upsert(retired);
    codexInteractionsStore.replaceQuestions(group.sessionId, [group]);
    codexInteractionsStore.upsert(group);
    const { questions } = codexInteractionsStore.snapshot(group.sessionId);
    expect(questions[0].status).toBe('retired');
    const view = render(<AsyncQuestionCards boundSessionId={group.sessionId} questions={questions} sendMessage={vi.fn()} />);
    expect(view.container.querySelector('[data-question-id]')).toBeNull();
  });

  it('retires questions when the native thread changes and ignores late events from the previous thread', () => {
    const group = { ...message(), sessionId: 'changed-thread-session' };
    codexInteractionsStore.setTurn(group.sessionId, 'turn-1', group.threadId);
    codexInteractionsStore.upsert(group);
    codexInteractionsStore.setTurn(group.sessionId, 'turn-2', 'new-thread');
    codexInteractionsStore.upsert(group);
    codexInteractionsStore.replaceQuestions(group.sessionId, [group]);
    expect(codexInteractionsStore.snapshot(group.sessionId).questions).toEqual([]);
  });
});

it('ignores stale replay and history during submission but accepts a newer rejection', () => {
  const group = { ...message(), sessionId: 'revision-session' };
  const submitting = { ...group, status: 'submitting' as const, answers: ['A'], revision: 1 };
  codexInteractionsStore.replaceQuestions(group.sessionId, [submitting]);
  codexInteractionsStore.upsert(group);
  codexInteractionsStore.replaceQuestions(group.sessionId, [group]);
  expect(codexInteractionsStore.snapshot(group.sessionId).questions).toEqual([submitting]);
  const rejected = { ...group, error: 'Retry', revision: 2 };
  codexInteractionsStore.upsert(rejected);
  codexInteractionsStore.upsert(submitting);
  expect(codexInteractionsStore.snapshot(group.sessionId).questions).toEqual([rejected]);
});
