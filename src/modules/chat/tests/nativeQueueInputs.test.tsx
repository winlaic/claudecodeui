import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { NativeQueueInputs } from '@/modules/chat/composer/NativeQueueInputs';
import { ComposerOperationErrors } from '@/modules/chat/composer/ComposerOperationErrors';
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

it('native pending inputs use existing queued-message cards and retain edit, reorder and delete', async () => {
  const state = queue();
  const view = render(<ComposerOperationErrors><NativeQueueInputs sessionId="session-a" queue={state} onRestore={async () => {}} /></ComposerOperationErrors>);
  expect(view.queryByRole('alert')).toBeNull();
  expect(view.queryByRole('status')).toBeNull();
  expect(view.queryByText('nativeQueue.title')).toBeNull();
  fireEvent.click(view.getAllByRole('button', { name: 'input.queue.edit' })[0]);
  const textarea = view.getByRole('textbox');
  fireEvent.change(textarea, { target: { value: 'Edited queued prompt' } });
  await act(async () => { fireEvent.click(view.getByRole('button', { name: 'nativeQueue.save' })); });
  expect(state.change).toHaveBeenCalledWith(expect.objectContaining({ kind: 'update', queuedInputId: 'first', input: { content: 'Edited queued prompt', images: [], files: [] } }));
  await act(async () => { fireEvent.click(view.getAllByRole('button', { name: 'nativeQueue.moveUp' })[1]); });
  expect(state.change).toHaveBeenCalledWith(expect.objectContaining({ kind: 'reorder', queuedInputIds: ['second', 'first'] }));
  await act(async () => { fireEvent.click(view.getAllByRole('button', { name: 'input.queue.delete' })[1]); });
  expect(state.change).toHaveBeenCalledWith(expect.objectContaining({ kind: 'remove', queuedInputId: 'second' }));
});

it('a failed native queue operation publishes an error rather than an operation-status panel', async () => {
  const state = queue(); state.data!.queuedInputs = [];
  state.data!.operations = [{ operationId: 'failed-queue', sessionId: 'session-a', kind: 'add', status: 'failed', error: 'Queue request failed', input: { content: 'Recover queued prompt' } }];
  const restore = vi.fn(async () => {});
  const view = render(<ComposerOperationErrors><NativeQueueInputs sessionId="session-a" queue={state} onRestore={restore} /></ComposerOperationErrors>);
  await act(async () => {});
  expect(view.getAllByRole('alert')).toHaveLength(1);
  expect(view.queryByRole('status')).toBeNull();
  expect(view.getByText('Queue request failed')).toBeTruthy();
  await act(async () => { fireEvent.click(view.getByRole('button', { name: 'historyOperation.restoreDraft' })); });
  expect(restore).toHaveBeenCalledWith({ content: 'Recover queued prompt' });
});
