import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import PendingInputCard from '@/modules/chat/composer/PendingInputCard';
import { api } from '@/shared/api';
import type { PendingChatInput } from '@/shared/types';

vi.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
const input: PendingChatInput = { delivery: 'send', messageId: 'message', sessionKey: 'session', content: 'my prompt', attachments: [],
  uploadedAttachments: [], status: 'blocked', writerThreadId: 'thread' };
const writer = { pid: 99, executable: '/Applications/ChatGPT.app/codex', startedAt: 'Sat Dec 19 20:20:28 2026', cwd: '/', threadIds: ['thread', 'other-thread'] };
const response = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { headers: { 'Content-Type': 'application/json' } });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test('writer identity is fetched only on request; cancel never terminates or resends', async () => {
  const preview = vi.spyOn(api.sessionWriterRecovery, 'preview').mockResolvedValue(response({ token: 'token', threadId: 'thread', writer }));
  const retry = vi.fn();
  const view = render(<PendingInputCard input={input} providerLabel="Codex" onRetryWriterConflict={retry} />);
  expect(preview).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole('button', { name: 'writerRecovery.inspect' }));
  await waitFor(() => expect(view.getByText(writer.executable)).toBeTruthy());
  expect(view.getByText('99')).toBeTruthy();
  expect(view.getByText(writer.startedAt)).toBeTruthy();
  fireEvent.click(view.getByRole('button', { name: 'writerRecovery.cancel' }));
  expect(view.queryByRole('dialog')).toBeNull();
  expect(retry).not.toHaveBeenCalled();
});

test('second confirmation is single flight and passes only the original input plus server-issued token', async () => {
  vi.spyOn(api.sessionWriterRecovery, 'preview').mockResolvedValue(response({ token: 'token', threadId: 'thread', writer }));
  let finish!: () => void;
  const retry = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const view = render(<PendingInputCard input={input} providerLabel="Codex" onRetryWriterConflict={retry} />);
  fireEvent.click(view.getByRole('button', { name: 'writerRecovery.inspect' }));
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
  fireEvent.click(view.getByRole('button', { name: 'writerRecovery.inspect' }));
  fireEvent.click(await view.findByRole('button', { name: 'writerRecovery.confirm' }));
  await waitFor(() => expect(view.getByRole('alert').textContent).toBe('writer changed'));
  expect(view.queryByRole('button', { name: 'writerRecovery.confirm' })).toBeNull();
  expect(view.getByRole('button', { name: 'writerRecovery.refresh' })).toBeTruthy();
  expect(view.getByText('my prompt')).toBeTruthy();
});

test('a changed native thread offers no termination action', async () => {
  vi.spyOn(api.sessionWriterRecovery, 'preview').mockResolvedValue(response({ token: 'token', threadId: 'replacement', writer }));
  const view = render(<PendingInputCard input={input} providerLabel="Codex" onRetryWriterConflict={vi.fn()} />);
  fireEvent.click(view.getByRole('button', { name: 'writerRecovery.inspect' }));
  await waitFor(() => expect(view.getByRole('alert').textContent).toBe('writerRecovery.threadChanged'));
  expect(view.queryByRole('button', { name: 'writerRecovery.confirm' })).toBeNull();
});
