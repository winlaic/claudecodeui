import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AsyncQuestionCards } from '@/modules/chat/composer/AsyncQuestionCards';
import { api } from '@/shared/api';
import { clearQuestionVisibility } from '@/modules/chat/hooks/useQuestionVisibility';
import { codexInteractionsStore } from '@/modules/chat/hooks/useCodexInteractions';
import type { AsyncQuestionMessage } from '@/shared/types';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key }) }));
const message = (options: string[] = ['Recommended', 'Alternative']): AsyncQuestionMessage => ({
  sessionId: 'question-session', threadId: 'native-thread', messageId: 'message-1', createdAt: '2026-12-05T00:00:00Z', status: 'pending',
  questions: [{ id: JSON.stringify(['request_user_input_async', 'message-1', 0]), question: 'Which approach?', options }],
});

beforeEach(() => { localStorage.clear(); clearQuestionVisibility(); });
afterEach(() => vi.restoreAllMocks());

describe('asynchronous questions beside the real composer controls', () => {
  it('jumps between questions, tracks edited answers and submits them in question order', () => {
    const sendMessage = vi.fn();
    const group = message([]);
    group.questions.push({ id: 'second', question: 'Second question?', options: ['Choice A', 'Choice B'] }, { id: 'third', question: 'Third question?', options: [] });
    const view = render(<AsyncQuestionCards boundSessionId="question-session" questions={[group]} sendMessage={sendMessage} />);
    const steps = within(screen.getByRole('navigation', { name: 'Questions' })).getAllByRole('button');
    expect(steps[0].getAttribute('aria-current')).toBe('step');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'First answer' } });
    expect(steps[0].dataset.answered).toBe('true');
    fireEvent.click(steps[2]);
    expect(steps[2].getAttribute('aria-current')).toBe('step');
    expect(screen.getByRole('textbox', { name: 'Third question?' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Submit' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(sendMessage).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Third answer' } });
    fireEvent.click(steps[1]);
    fireEvent.click(screen.getByRole('radio', { name: 'Choice B' }));
    expect(steps[1].dataset.answered).toBe('true');
    fireEvent.click(steps[0]);
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('First answer');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '   ' } });
    expect(steps[0].dataset.answered).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Collapse' }));
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    fireEvent.click(steps[0]);
    expect(screen.getByRole('textbox')).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Revised first answer' } });
    view.unmount();
    render(<AsyncQuestionCards boundSessionId="question-session" questions={[group]} sendMessage={sendMessage} />);
    const restored = within(screen.getByRole('navigation', { name: 'Questions' })).getAllByRole('button');
    expect(restored.every(button => button.dataset.answered === 'true')).toBe(true);
    fireEvent.click(restored[1]);
    expect((screen.getByRole('radio', { name: 'Choice B' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '' } });
    expect((screen.getByRole('radio', { name: 'Choice B' }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole('radio', { name: 'Choice B' }));
    fireEvent.click(restored[2]);
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Third answer');
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(sendMessage.mock.calls[0][0].answers).toEqual(['Revised first answer', 'Choice B', 'Third answer']);
  });

  it('keeps navigation within range when the pending question list becomes shorter', () => {
    const group = message([]);
    group.questions.push({ id: 'second', question: 'Second question?', options: [] });
    const props = { boundSessionId: 'question-session', sendMessage: vi.fn() };
    const view = render(<AsyncQuestionCards {...props} questions={[group]} />);
    fireEvent.click(within(screen.getByRole('navigation')).getAllByRole('button')[1]);
    view.rerender(<AsyncQuestionCards {...props} questions={[{ ...group, questions: group.questions.slice(0, 1) }]} />);
    expect(screen.getByRole('textbox', { name: 'Which approach?' })).toBeTruthy();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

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
    fireEvent.click(screen.getByRole('radio', { name: /Recommended/ }));
    expect((answer as HTMLInputElement).value).toBe('Recommended');
    expect(sendMessage).not.toHaveBeenCalled();
    fireEvent.change(answer, { target: { value: 'Recommended with my revision' } });
    const newline = fireEvent.keyDown(answer, { key: 'Enter', shiftKey: true });
    expect(newline).toBe(true);
    expect(sendMessage).not.toHaveBeenCalled();
    fireEvent.keyDown(answer, { key: 'Enter' });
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
    expect(view.container.querySelector('.async-question-card-header')?.textContent).toContain('Which approach?');
    expect(view.container.querySelector('header .lg-button, header .lg-glass')).toBeNull();
    expect(screen.queryByRole('button', { name: /Other/ })).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: 'Which approach?' }), { target: { value: 'My approach' } });
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(view.container.querySelector('.async-question-card-header')?.textContent).toContain('Any constraints?');
    fireEvent.change(screen.getByRole('textbox', { name: 'Any constraints?' }), { target: { value: 'Keep the architecture' } });
    fireEvent.click(screen.getByRole('button', { name: 'Collapse' }));
    expect(screen.queryByRole('textbox')).toBeNull();
    view.unmount();
    clearQuestionVisibility(); // A full page reload drops temporary disclosure but preserves drafts.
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

it('keeps a collapsed card and draft on failed dismissal and permits retry without sending an answer', async () => {
  const group = { ...message(), sessionId: 'dismiss-test' };
  const sendMessage = vi.fn();
  const dismiss = vi.spyOn(api.providers, 'dismissAsyncQuestion').mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(new Response(JSON.stringify({ success: true, data: { ...group, status: 'dismissed', revision: 1 } })));
  render(<AsyncQuestionCards questions={[group]} boundSessionId={group.sessionId} sendMessage={sendMessage} />);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'unsent' } });
  fireEvent.click(screen.getByRole('button', { name: 'Collapse' }));
  const close = screen.getByRole('button', { name: 'Dismiss question' });
  fireEvent.click(close);
  expect((await screen.findByRole('alert')).textContent).toContain('try again');
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
  expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('unsent');
  fireEvent.click(close);
  await waitFor(() => expect(codexInteractionsStore.snapshot(group.sessionId).questions[0]?.status).toBe('dismissed'));
  expect(dismiss).toHaveBeenCalledWith(group.sessionId, group.threadId, group.messageId, 0);
  expect(sendMessage).not.toHaveBeenCalled();
  expect(localStorage.getItem(`codex-question-answers:${group.sessionId}:${group.threadId}:${group.messageId}`)).toBeNull();
});
