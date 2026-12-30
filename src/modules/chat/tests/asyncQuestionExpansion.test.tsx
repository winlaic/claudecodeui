import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AsyncQuestionCards } from '@/modules/chat/composer/AsyncQuestionCards';
import { clearQuestionVisibility } from '@/modules/chat/hooks/useQuestionVisibility';
import type { AsyncQuestionMessage } from '@/shared/types';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key }) }));

function question(id: string, createdAt: string): AsyncQuestionMessage {
  return { sessionId: 'session', threadId: 'thread', messageId: id, createdAt, status: 'pending',
    questions: [{ id: `${id}-item`, question: id, options: [] }] };
}

const older = question('older', '2026-12-14T00:00:00Z');
const latest = question('latest', '2026-12-14T00:00:01Z');
const newer = question('newer', '2026-12-14T00:00:02Z');
const card = (id: string) => document.querySelector<HTMLElement>(`[data-question-id="${id}"]`)!;
const controls = (id: string) => within(card(id));
const panel = (questions: AsyncQuestionMessage[], sendMessage = vi.fn()) =>
  <AsyncQuestionCards questions={questions} boundSessionId="session" sendMessage={sendMessage} />;

beforeEach(() => { localStorage.clear(); clearQuestionVisibility(); });

describe('pending question disclosure preferences', () => {
  it('automatically expands the newest request even when history arrives out of order', () => {
    render(panel([latest, older]));
    expect(screen.getByRole('textbox').getAttribute('aria-label')).toBe('latest');
    expect(card('latest').dataset.expansionMode).toBe('auto');
    expect(card('older').dataset.expansionMode).toBe('auto');
  });

  it('keeps equal timestamps stable and removes revoked requests from consideration', () => {
    render(panel([older, { ...latest, createdAt: older.createdAt }, { ...newer, status: 'revoked' }]));
    expect(screen.getByRole('textbox').getAttribute('aria-label')).toBe('latest');
    expect(card('newer')).toBeNull();
  });

  it('automatically hands expansion to the previous request only after answer acknowledgement', () => {
    const sendMessage = vi.fn();
    const view = render(panel([older, latest], sendMessage));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'My answer' } });
    fireEvent.click(controls('latest').getByRole('button', { name: 'Submit' }));
    expect(controls('older').queryByRole('textbox')).toBeNull();
    view.rerender(panel([older, { ...latest, status: 'submitting' }], sendMessage));
    expect(controls('older').queryByRole('textbox')).toBeNull();
    view.rerender(panel([older, { ...latest, status: 'answered' }], sendMessage));
    expect(card('latest')).toBeNull();
    expect(screen.getByRole('textbox').getAttribute('aria-label')).toBe('older');
  });

  it('does not promote the previous auto card when the newest request is explicitly collapsed', () => {
    const view = render(panel([older, latest]));
    fireEvent.click(controls('latest').getByRole('button', { name: 'Collapse' }));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(card('latest').dataset.expansionMode).toBe('collapsed');
    expect(card('older').dataset.expansionMode).toBe('auto');
    view.rerender(panel([older, { ...latest, error: 'Please retry' }]));
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('keeps explicitly expanded old cards open as newer requests arrive', () => {
    const view = render(panel([older, latest]));
    fireEvent.click(controls('older').getByRole('button', { name: 'Expand' }));
    expect(screen.getAllByRole('textbox')).toHaveLength(2);
    view.rerender(panel([older, latest, newer]));
    expect(controls('older').getByRole('textbox')).toBeTruthy();
    expect(controls('latest').queryByRole('textbox')).toBeNull();
    expect(controls('newer').getByRole('textbox')).toBeTruthy();
    expect(card('older').dataset.expansionMode).toBe('expanded');
  });

  it('preserves an explicit collapse after the latest request disappears', () => {
    const view = render(panel([older, latest]));
    fireEvent.click(controls('older').getByRole('button', { name: 'Expand' }));
    fireEvent.click(controls('older').getByRole('button', { name: 'Collapse' }));
    view.rerender(panel([older, { ...latest, status: 'answered' }]));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(card('older').dataset.expansionMode).toBe('collapsed');
  });

  it('keeps the form and draft when collapsed independently of permanent dismissal', () => {
    const sendMessage = vi.fn();
    render(panel([older, latest], sendMessage));
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Saved answer' } });
    expect(controls('latest').getByRole('button', { name: 'Dismiss question' })).toBeTruthy();
    fireEvent.click(controls('latest').getByRole('button', { name: 'Collapse' }));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(card('latest').dataset.expansionMode).toBe('collapsed');
    expect(card('older').dataset.expansionMode).toBe('auto');
    expect(document.contains(input)).toBe(true);
    expect(sendMessage).not.toHaveBeenCalled();
    fireEvent.click(controls('latest').getByRole('button', { name: 'Expand' }));
    expect(screen.getByRole('textbox')).toBe(input);
    expect((input as HTMLInputElement).value).toBe('Saved answer');
  });

  it('preserves a draft when a new question automatically collapses the old one', () => {
    const view = render(panel([older, latest]));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Draft before new question' } });
    view.rerender(panel([older, latest, newer]));
    expect(controls('latest').queryByRole('textbox')).toBeNull();
    view.rerender(panel([older, latest, { ...newer, status: 'answered' }]));
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('Draft before new question');
  });

  it('isolates disclosure preferences by native thread and session', () => {
    const view = render(panel([latest]));
    fireEvent.click(controls('latest').getByRole('button', { name: 'Collapse' }));
    view.rerender(panel([{ ...latest, threadId: 'next-thread' }]));
    expect(card('latest').dataset.expansionMode).toBe('auto');
    expect(screen.getByRole('textbox')).toBeTruthy();
    fireEvent.click(controls('latest').getByRole('button', { name: 'Collapse' }));
    view.rerender(<AsyncQuestionCards questions={[{ ...latest, sessionId: 'next-session' }]} boundSessionId="next-session" sendMessage={vi.fn()} />);
    expect(card('latest').dataset.expansionMode).toBe('auto');
    expect(screen.getByRole('textbox')).toBeTruthy();
  });
});
