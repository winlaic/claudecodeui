import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { NativeQueueInputs } from '@/modules/chat/composer/NativeQueueInputs';
import { ComposerOperationErrors } from '@/modules/chat/composer/ComposerOperationErrors';
import { api } from '@/shared/api';
import type { useNativeQueue } from '@/modules/chat/hooks/useNativeQueue';

vi.mock('react-i18next', () => { const t = (key: string) => key; return { useTranslation: () => ({ t }) }; });
afterEach(() => vi.restoreAllMocks());

function queue(): ReturnType<typeof useNativeQueue> {
  return {
    data: { queuedInputs: [
      { id: 'first', clientId: 'first-client', input: { content: 'First queued prompt', images: [], files: [] } },
      { id: 'second', clientId: 'second-client', input: { content: 'Second queued prompt' } },
    ], operations: [] }, error: null, intent: null,
    enqueue: vi.fn(async () => {}), change: vi.fn(async () => {}), refresh: vi.fn(async () => {}),
    act: async (action) => { await action(); }, cancelIntent: vi.fn(async () => true), clearIntent: vi.fn(),
  };
}

it('native queue cards withdraw by removing the input before appending its draft, and discard without confirmation', async () => {
  const state = queue();
  const restored: string[] = [];
  const view = render(<ComposerOperationErrors><NativeQueueInputs sessionId="session-a" queue={state} onRestore={async (input, remove) => {
    await remove?.(); restored.push(input.content);
  }} /></ComposerOperationErrors>);
  expect(view.queryByRole('button')).toBeNull();
  fireEvent.contextMenu(view.getByText('Second queued prompt'), { button: 2 });
  const withdraw = await view.findByRole('menuitem', { name: 'submissionQueue.withdraw' });
  expect(view.queryByRole('menuitem', { name: 'input.send' })).toBeNull();
  await act(async () => { fireEvent.click(withdraw); });
  expect(restored).toEqual(['Second queued prompt']);
  expect(state.change).toHaveBeenCalledWith(expect.objectContaining({ kind: 'remove', queuedInputId: 'second' }));
  fireEvent.contextMenu(view.getByText('First queued prompt'), { button: 2 });
  await view.findByRole('menuitem', { name: 'input.send' });
  await act(async () => { fireEvent.click(view.getByRole('menuitem', { name: 'submissionQueue.discard' })); });
  expect(state.change).toHaveBeenCalledWith(expect.objectContaining({ kind: 'remove', queuedInputId: 'first' }));
});

it('a snapshot arriving before local acceptance does not duplicate the input or promote the next entry', () => {
  const state = queue();
  state.data!.operations = [{ operationId: 'later', sessionId: 'session-a', kind: 'start', queuedInputId: 'second', status: 'failed' }];
  const view = render(<ComposerOperationErrors><NativeQueueInputs sessionId="session-a" queue={state}
    pendingInputIds={['first-client']} onRestore={vi.fn()} /></ComposerOperationErrors>);
  expect(view.queryByText('First queued prompt')).toBeNull();
  expect(view.getByText('Second queued prompt')).toBeTruthy();
  expect(view.container.querySelector('[data-failed="true"], button')).toBeNull();
});

it('a conflicting start receipt only allows reconciliation and never starts a new turn', async () => {
  const state = queue();
  state.data!.operations = [{ operationId: 'check', sessionId: 'session-a', kind: 'start', queuedInputId: 'first',
    status: 'failed', needsReconciliation: true }];
  const reconcile = vi.spyOn(api.sessionQueue, 'reconcile').mockResolvedValue(Response.json({ success: true }));
  const start = vi.spyOn(api.sessionQueue, 'start');
  const view = render(<ComposerOperationErrors><NativeQueueInputs sessionId="session-a" queue={state} onRestore={vi.fn()} /></ComposerOperationErrors>);
  expect(view.container.querySelector('[data-failed="true"]')).toBeNull();
  expect(view.getAllByRole('button')).toHaveLength(1);
  await act(async () => fireEvent.click(view.getByRole('button', { name: 'submissionQueue.checkReceipt' })));
  expect(reconcile).toHaveBeenCalledWith('session-a', 'check');
  expect(start).not.toHaveBeenCalled();
});

it('a failed native intent stays on a red queue card and withdrawal cancels it before restoring its draft', async () => {
  const state = queue(); state.data!.queuedInputs = [];
  state.intent = { operationId: 'failed-queue', clientId: 'client', kind: 'add', input: { content: 'Recover queued prompt' } };
  state.data!.operations = [{ ...state.intent, sessionId: 'session-a', status: 'failed', error: 'Queue request failed' }];
  const restore = vi.fn(async (_input, remove) => { await remove?.(); });
  const view = render(<ComposerOperationErrors><NativeQueueInputs sessionId="session-a" queue={state} onRestore={restore} /></ComposerOperationErrors>);
  expect(view.container.querySelector('[data-failed="true"]')).toBeTruthy();
  expect(view.queryByRole('button', { name: 'submissionQueue.withdraw' })).toBeNull();
  fireEvent.click(view.getByRole('button', { name: 'submissionQueue.failureActions', expanded: false }));
  expect(view.getByRole('status').textContent).toBe('Queue request failed');
  await act(async () => fireEvent.click(view.getByRole('button', { name: 'submissionQueue.withdraw' })));
  expect(state.cancelIntent).toHaveBeenCalledTimes(1);
  expect(state.clearIntent).toHaveBeenCalledTimes(1);
  expect(restore.mock.calls[0][0]).toEqual({ content: 'Recover queued prompt' });
});
