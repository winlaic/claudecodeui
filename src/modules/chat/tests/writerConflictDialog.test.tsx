import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import PendingInputCard from '@/modules/chat/composer/PendingInputCard';
import { api } from '@/shared/api';
import type { PendingChatInput } from '@/shared/types';

vi.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
const input: PendingChatInput = { delivery: 'send', messageId: 'message', sessionKey: 'session', content: 'my prompt', attachments: [],
  uploadedAttachments: [], status: 'failed', writerThreadId: 'thread' };
const writer = { pid: 99, executable: '/Applications/ChatGPT.app/codex', startedAt: 'Sat Dec 19 20:20:28 2026', cwd: '/', threadIds: ['thread', 'other-thread'] };
const response = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { headers: { 'Content-Type': 'application/json' } });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function expandFailure() {
  const toggle = screen.getByRole('button', { name: 'submissionQueue.failureActions', expanded: false });
  fireEvent.click(toggle);
  return toggle;
}

test.each(['sending', 'queued', 'accepted', 'restoring', 'discarding', 'failed', 'blocked', 'unknown'] as const)(
  'a %s message behind the queue head shows only a neutral user bubble', status => {
    const view = render(<PendingInputCard input={{ ...input, status }} providerLabel="Codex" canSubmit={false}
      onRetryInput={vi.fn()} onRestoreInput={vi.fn()} onDiscardInput={vi.fn()} onRetryWriterConflict={vi.fn()} />);
    expect(view.container.querySelector('.transcript-user-bubble')?.textContent).toBe(input.content);
    expect(view.container.querySelector('[data-failed="true"], .submission-queue-feedback, button')).toBeNull();
  });

test.each(['failed', 'blocked'] as const)('a %s queue head reveals its reason and controls only on demand', status => {
  const confirm = vi.spyOn(window, 'confirm');
  const discard = vi.fn();
  const view = render(<PendingInputCard input={{ ...input, status, writerThreadId: undefined, error: 'network failure' }} providerLabel="Codex"
    onRetryInput={vi.fn()} onRestoreInput={vi.fn()} onDiscardInput={discard} />);
  const toggle = view.getByRole('button');
  expect(toggle.getAttribute('aria-label')).toBe('submissionQueue.failureActions');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(toggle.classList.contains('lg-glass')).toBe(false);
  const panel = document.getElementById(toggle.getAttribute('aria-controls')!)!;
  expect(panel.hasAttribute('inert')).toBe(true);
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(panel.hasAttribute('inert')).toBe(false);
  expect(view.getByRole('status').textContent).toBe('submissionQueue.failed');
  expect(view.getByText('network failure').closest('details')?.open).toBe(false);
  expect(view.getAllByRole('button').filter(button => !button.closest('details')).map(button => button.getAttribute('aria-label'))).toEqual([
    'submissionQueue.failureActions', 'submissionQueue.retry', 'submissionQueue.withdraw', 'submissionQueue.discard',
  ]);
  fireEvent.click(toggle);
  expect(panel.hasAttribute('inert')).toBe(true);
  expect(view.getAllByRole('button')).toEqual([toggle]);
  expect(discard).not.toHaveBeenCalled();
  expandFailure();
  fireEvent.click(view.getByRole('button', { name: 'submissionQueue.discard' }));
  expect(discard).toHaveBeenCalledTimes(1);
  expect(confirm).not.toHaveBeenCalled();
});

test('a retry that fails again starts collapsed even for the same message', () => {
  const retry = vi.fn();
  const renderInput = (status: PendingChatInput['status']) => (
    <PendingInputCard input={{ ...input, status }} providerLabel="Codex" onRetryInput={retry} />
  );
  const view = render(renderInput('failed'));
  expandFailure();
  fireEvent.click(view.getByRole('button', { name: 'submissionQueue.retry' }));
  expect(retry).toHaveBeenCalledExactlyOnceWith(input);
  view.rerender(renderInput('sending'));
  expect(view.queryByRole('button')).toBeNull();
  view.rerender(renderInput('failed'));
  expect(view.getByRole('button', { name: 'submissionQueue.failureActions', expanded: false })).toBeTruthy();
  expect(view.queryByRole('button', { name: 'submissionQueue.retry' })).toBeNull();
});

test('an unconfirmed input offers only a receipt check, without failure styling', () => {
  const check = vi.fn();
  const view = render(<PendingInputCard input={{ ...input, status: 'unknown' }} providerLabel="Codex" onRetryInput={check}
    onRestoreInput={vi.fn()} onDiscardInput={vi.fn()} onRetryWriterConflict={vi.fn()} />);
  expect(view.container.querySelector('[data-failed="true"]')).toBeNull();
  expect(view.getAllByRole('button')).toHaveLength(1);
  fireEvent.click(view.getByRole('button', { name: 'submissionQueue.checkReceipt' }));
  expect(check).toHaveBeenCalledOnce();
});

test('writer identity is fetched only on request; cancel never terminates or resends', async () => {
  const preview = vi.spyOn(api.sessionWriterRecovery, 'preview').mockResolvedValue(response({ token: 'token', threadId: 'thread', writer }));
  const retry = vi.fn();
  const view = render(<PendingInputCard input={input} providerLabel="Codex" onRetryWriterConflict={retry} />);
  expandFailure();
  expect(preview).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole('button', { name: 'submissionQueue.sessionInUse' }));
  await waitFor(() => expect(view.getByText(writer.executable)).toBeTruthy());
  expect(view.getByText('99')).toBeTruthy();
  expect(view.getByText(writer.startedAt)).toBeTruthy();
  fireEvent.click(view.getByRole('button', { name: 'writerRecovery.cancel' }));
  expect(view.queryByRole('dialog')).toBeNull();
  expect(retry).not.toHaveBeenCalled();
});

test('the occupied session opens a preview and absent callbacks leave no disabled controls', () => {
  const view = render(<PendingInputCard input={input} providerLabel="Codex" onRetryWriterConflict={vi.fn()} />);
  const toggle = expandFailure();
  const inspect = view.getByRole('button', { name: 'submissionQueue.sessionInUse', description: 'submissionQueue.writerOccupied' });
  expect(view.getAllByRole('button')).toEqual([toggle, inspect]);
  expect(view.container.querySelector('.transcript-user-bubble')!.contains(inspect)).toBe(false);
  expect(inspect.getAttribute('aria-haspopup')).toBe('dialog');
  expect(inspect.hasAttribute('data-destructive')).toBe(false);
});

test('a read-only conflict explains the failure without offering writer recovery', () => {
  const view = render(<PendingInputCard input={input} providerLabel="Codex" canSubmit={false} isHead onRetryWriterConflict={vi.fn()} />);
  const toggle = expandFailure();
  expect(view.getByRole('status').textContent).toBe('submissionQueue.writerOccupied');
  expect(view.getByRole('status').classList.contains('sr-only')).toBe(false);
  expect(view.getAllByRole('button')).toEqual([toggle]);
});

test('second confirmation is single flight and passes only the original input plus server-issued token', async () => {
  vi.spyOn(api.sessionWriterRecovery, 'preview').mockResolvedValue(response({ token: 'token', threadId: 'thread', writer }));
  let finish!: () => void;
  const retry = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const view = render(<PendingInputCard input={input} providerLabel="Codex" onRetryWriterConflict={retry} />);
  expandFailure();
  fireEvent.click(view.getByRole('button', { name: 'submissionQueue.sessionInUse' }));
  const confirm = await view.findByRole('button', { name: 'writerRecovery.confirm' });
  fireEvent.click(confirm); fireEvent.click(confirm);
  expect(retry).toHaveBeenCalledExactlyOnceWith(input, 'token');
  expect(view.getByRole('button', { name: 'writerRecovery.stopping' }).hasAttribute('disabled')).toBe(true);
  await act(async () => finish());
  expect(view.queryByRole('dialog')).toBeNull();
});

test('failed confirmation invalidates the old preview and retains the original message for another review', async () => {
  vi.spyOn(api.sessionWriterRecovery, 'preview').mockResolvedValue(response({ token: 'token', threadId: 'thread', writer }));
  const retry = vi.fn().mockRejectedValue(new Error('writer changed'));
  const view = render(<PendingInputCard input={input} providerLabel="Codex" onRetryWriterConflict={retry} />);
  expandFailure();
  fireEvent.click(view.getByRole('button', { name: 'submissionQueue.sessionInUse' }));
  fireEvent.click(await view.findByRole('button', { name: 'writerRecovery.confirm' }));
  await waitFor(() => expect(view.getByRole('alert').textContent).toBe('writer changed'));
  expect(view.queryByRole('button', { name: 'writerRecovery.confirm' })).toBeNull();
  expect(view.getByRole('button', { name: 'writerRecovery.refresh' })).toBeTruthy();
  expect(view.getByText('my prompt')).toBeTruthy();
});

test('a changed native thread offers no termination action', async () => {
  vi.spyOn(api.sessionWriterRecovery, 'preview').mockResolvedValue(response({ token: 'token', threadId: 'replacement', writer }));
  const view = render(<PendingInputCard input={input} providerLabel="Codex" onRetryWriterConflict={vi.fn()} />);
  expandFailure();
  fireEvent.click(view.getByRole('button', { name: 'submissionQueue.sessionInUse' }));
  await waitFor(() => expect(view.getByRole('alert').textContent).toBe('writerRecovery.threadChanged'));
  expect(view.queryByRole('button', { name: 'writerRecovery.confirm' })).toBeNull();
});
