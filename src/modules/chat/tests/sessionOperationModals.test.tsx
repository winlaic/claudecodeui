import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { SessionHistoryPreviewModal } from '@/modules/chat/modals/SessionHistoryPreviewModal';
import { SessionMigrationModal } from '@/modules/chat/modals/SessionMigrationModal';
import { NativeQueuedInputEditModal } from '@/modules/chat/modals/NativeQueuedInputEditModal';
import { SessionForkAssociationModal } from '@/modules/chat/modals/SessionForkAssociationModal';
import { api } from '@/shared/api';
import type { SessionHistoryConfirmation } from '@/shared/types';

vi.mock('react-i18next', () => { const t = (key: string) => key; return { useTranslation: () => ({ t }) }; });
afterEach(() => vi.restoreAllMocks());

const response = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { headers: { 'Content-Type': 'application/json' } });
const confirmation: SessionHistoryConfirmation = { sessionId: 'session-a', kind: 'edit-send', preview: {
  previewToken: 'token', targetTurnId: 'turn-a', historyVersion: 4, removedTurns: 2, canRevert: true, queuedInputs: [], restoredInput: { content: 'Original prompt' },
} };

it('the edit confirmation has an accessible visible heading and cancellation never accepts the operation', async () => {
  const resolve = vi.fn();
  render(<SessionHistoryPreviewModal confirmation={confirmation} onResolve={resolve} />);
  const dialog = screen.getByRole('dialog', { name: 'historyOperation.editTitle' });
  expect(within(dialog).getByRole('heading', { name: 'historyOperation.editTitle' })).toBeTruthy();
  expect(dialog.getAttribute('aria-describedby')).toBe(screen.getByText('historyOperation.editDescription').id);
  await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'misc.close' })));
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(resolve).toHaveBeenCalledWith(false);
  expect(resolve).not.toHaveBeenCalledWith(true);
});

it('an ineligible history preview retains the original input and cannot be confirmed', () => {
  const resolve = vi.fn();
  render(<SessionHistoryPreviewModal confirmation={{ ...confirmation, preview: { ...confirmation.preview, canRevert: false, reason: 'SESSION_BUSY' } }} onResolve={resolve} />);
  expect(screen.getByText('Original prompt')).toBeTruthy();
  expect(within(screen.getByRole('alert')).getByText('historyOperation.reason.SESSION_BUSY')).toBeTruthy();
  const confirm = screen.getByRole('button', { name: 'historyOperation.confirm' }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  fireEvent.click(confirm);
  expect(resolve).not.toHaveBeenCalled();
});

it('the migration dialog still binds confirmation to the official preview and history revision', async () => {
  vi.spyOn(api.sessionMigration, 'preview').mockResolvedValue(response({ report: { status: 'eligible', message: 'Native history can be migrated' }, historyVersion: 7 }));
  const start = vi.spyOn(api.sessionMigration, 'start').mockResolvedValue(response({}));
  const onStarted = vi.fn(); const onClose = vi.fn();
  render(<SessionMigrationModal sessionId="session-a" onClose={onClose} onStarted={onStarted} />);
  await screen.findByText('migration.report.eligible');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'migration.confirm' })); });
  expect(start).toHaveBeenCalledWith('session-a', expect.objectContaining({ historyVersion: 7, confirmed: true, operationId: expect.any(String) }));
  expect(onStarted).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
});

it('saving a queued edit blocks dismissal until it settles and preserves the typed input on failure', async () => {
  let reject!: (error: Error) => void;
  const onSave = vi.fn(() => new Promise<void>((_resolve, fail) => { reject = fail; }));
  const onClose = vi.fn();
  render(<NativeQueuedInputEditModal input={{ content: 'Queued prompt' }} writable onClose={onClose} onSave={onSave} />);
  const input = screen.getByRole('textbox', { name: 'nativeQueue.messageContent' });
  fireEvent.change(input, { target: { value: 'Updated queued prompt' } });
  fireEvent.click(screen.getByRole('button', { name: 'nativeQueue.save' }));
  fireEvent.keyDown(document, { key: 'Escape' });
  expect((screen.getByRole('button', { name: 'misc.close' }) as HTMLButtonElement).disabled).toBe(true);
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => { reject(new Error('Queue update failed')); });
  expect(onSave).toHaveBeenCalledWith('Updated queued prompt');
  expect((input as HTMLTextAreaElement).value).toBe('Updated queued prompt');
  expect(within(screen.getByRole('alert')).getByText('Queue update failed')).toBeTruthy();
});

it('the fork association footer submits its form and waits for association before closing', async () => {
  const associate = vi.spyOn(api.sessionForks, 'associate').mockResolvedValue(response({}));
  const onAssociated = vi.fn(async () => {}); const onClose = vi.fn();
  render(<SessionForkAssociationModal sessionId="session-a" operationId="fork-a" onClose={onClose} onAssociated={onAssociated} />);
  fireEvent.change(screen.getByRole('textbox', { name: 'nativeCommands.nativeId' }), { target: { value: 'verified-native-fork' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'nativeCommands.associate' })); });
  expect(associate).toHaveBeenCalledWith('session-a', 'fork-a', 'verified-native-fork');
  expect(onAssociated).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
});
