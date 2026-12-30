import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { ComposerTranscriptOverlay } from '@/modules/chat/composer/ComposerTranscriptOverlay';
import { clearQuestionVisibility } from '@/modules/chat/hooks/useQuestionVisibility';
import type { AsyncQuestionMessage, PendingPermissionRequest } from '@/shared/types';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, options?: { defaultValue?: string; count?: number }) =>
  (options?.defaultValue ?? key).replace('{{count}}', String(options?.count ?? '')) }) }));
const question: AsyncQuestionMessage = { sessionId: 'session', threadId: 'thread', messageId: 'question', status: 'pending', createdAt: '2026-12-18T00:00:00Z',
  questions: [{ id: 'question-item', question: 'Which target?', options: [] }] };
const approval = (requestId: string): PendingPermissionRequest => ({ requestId, toolName: 'Bash', context: { rememberable: false }, input: {
  command: 'python - <<\'PY\'\nif True:\n    print("preserve indentation")\nPY', reason: `Approve ${requestId}`, cwd: '/project',
} });
afterEach(() => { cleanup(); clearQuestionVisibility(); localStorage.clear(); vi.clearAllMocks(); vi.restoreAllMocks(); });
const decisions = vi.fn();
function panel(requests = [approval('older'), approval('latest')]) {
  return <ComposerTranscriptOverlay questions={[question]} showJump onJump={vi.fn()} sendMessage={vi.fn()} boundSessionId="session" isConnected
    permissions={{ pendingPermissionRequests: requests, providerLabel: 'Codex', handlePermissionDecision: decisions, handleGrantToolPermission: vi.fn() }} />;
}
const card = (id: string) => document.querySelector<HTMLElement>(`[data-permission-id="${id}"]`)!;

test('approvals precede questions in one viewport and only the newest request auto-expands', () => {
  const view = render(panel());
  expect(view.container.querySelectorAll('.async-question-cards')).toHaveLength(1);
  expect([...view.container.querySelectorAll('[data-permission-id], [data-question-id]')].map(node =>
    node.getAttribute('data-permission-id') ?? node.getAttribute('data-question-id'))).toEqual(['latest', 'older', 'question']);
  expect(screen.getByRole('button', { name: 'Hide pending requests (3)' })).toBeTruthy();
  expect(within(card('latest')).getByRole('button', { name: 'Allow once' })).toBeTruthy();
  expect(within(card('older')).queryByRole('button', { name: 'Allow once' })).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(decisions).not.toHaveBeenCalled();
});

test('handling approvals advances priority and restores question auto-expansion after the last one', () => {
  const view = render(panel());
  fireEvent.click(within(card('latest')).getByRole('button', { name: 'Allow once' }));
  expect(decisions).toHaveBeenLastCalledWith('latest', { allow: true });
  view.rerender(panel([approval('older')]));
  expect(within(card('older')).getByRole('button', { name: 'Allow once' })).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
  view.rerender(panel([]));
  expect(screen.getByRole('textbox').getAttribute('aria-label')).toBe('Which target?');
  expect(screen.getByRole('button', { name: 'Hide unanswered questions (1)' })).toBeTruthy();
});

test('manual question disclosure and its draft survive hiding the channel and new approvals', () => {
  const view = render(panel());
  const questionCard = view.container.querySelector<HTMLElement>('[data-question-id]')!;
  fireEvent.click(within(questionCard).getByRole('button', { name: 'Expand' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Keep this answer' } });
  fireEvent.click(screen.getByRole('button', { name: 'Hide pending requests (3)' }));
  expect(view.container.querySelector('.composer-question-stack')!.hasAttribute('hidden')).toBe(true);
  view.rerender(panel([approval('older'), approval('latest'), approval('newest')]));
  expect(view.container.querySelector('.composer-question-stack')!.hasAttribute('hidden')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Show pending requests (4)' }));
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Keep this answer');
  expect(questionCard.dataset.expansionMode).toBe('expanded');
});

test('collapsing the latest approval does not promote an older auto card', () => {
  render(panel());
  fireEvent.click(within(card('latest')).getByRole('button', { name: 'Collapse' }));
  expect(card('latest').dataset.expansionMode).toBe('collapsed');
  expect(screen.queryByRole('button', { name: 'Allow once' })).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
});

test('the readable command preserves whitespace while original metadata stays folded', () => {
  render(panel([approval('latest')]));
  const permission = card('latest');
  expect(permission.querySelector('.permission-request-command')!.textContent).toBe((approval('latest').input as { command: string }).command);
  expect(within(permission).getByText('Approve latest')).toBeTruthy();
  expect(permission.querySelector('details')!.hasAttribute('open')).toBe(false);
  expect(within(permission).queryByRole('button', { name: 'Allow & remember' })).toBeNull();
  fireEvent.click(within(permission).getByRole('button', { name: 'Deny' }));
  expect(decisions).toHaveBeenLastCalledWith('latest', { allow: false, message: 'misc.userDeniedTool' });
});

test('plan and registered input panels do not become ordinary approvals or inflate the overlay count', () => {
  render(panel([{ ...approval('plan'), toolName: 'ExitPlanMode' }, { ...approval('form'), toolName: 'AskUserQuestion' }]));
  expect(document.querySelectorAll('[data-permission-id]')).toHaveLength(0);
  expect(screen.getByRole('button', { name: 'Hide unanswered questions (1)' })).toBeTruthy();
  expect(screen.getByRole('textbox')).toBeTruthy();
});
