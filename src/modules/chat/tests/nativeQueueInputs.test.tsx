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

it('native queue cards withdraw by removing the input before appending its draft, and discard without confirmation', async () => {
  const state = queue();
  const restored: string[] = [];
  const view = render(<ComposerOperationErrors><NativeQueueInputs sessionId="session-a" queue={state} onRestore={async (input, remove) => {
    await remove?.(); restored.push(input.content);
  }} /></ComposerOperationErrors>);
  expect(view.getAllByRole('button', { name: 'submissionQueue.retry' })).toHaveLength(2);
  await act(async () => { fireEvent.click(view.getAllByRole('button', { name: 'submissionQueue.withdraw' })[1]); });
  expect(restored).toEqual(['Second queued prompt']);
  expect(state.change).toHaveBeenCalledWith(expect.objectContaining({ kind: 'remove', queuedInputId: 'second' }));
  await act(async () => { fireEvent.click(view.getAllByRole('button', { name: 'submissionQueue.discard' })[0]); });
  expect(state.change).toHaveBeenCalledWith(expect.objectContaining({ kind: 'remove', queuedInputId: 'first' }));
});

it('a failed native intent stays on a red queue card and withdrawal cancels it before restoring its draft', async () => {
  const state = queue(); state.data!.queuedInputs = [];
  state.intent = { operationId: 'failed-queue', clientId: 'client', kind: 'add', input: { content: 'Recover queued prompt' } };
  state.data!.operations = [{ ...state.intent, sessionId: 'session-a', status: 'failed', error: 'Queue request failed' }];
  const restore = vi.fn(async (_input, remove) => { await remove?.(); });
  const view = render(<ComposerOperationErrors><NativeQueueInputs sessionId="session-a" queue={state} onRestore={restore} /></ComposerOperationErrors>);
  expect(view.getByText('Queue request failed')).toBeTruthy();
  expect(view.container.querySelector('[data-failed="true"]')).toBeTruthy();
  await act(async () => fireEvent.click(view.getByRole('button', { name: 'submissionQueue.withdraw' })));
  expect(state.cancelIntent).toHaveBeenCalledTimes(1);
  expect(state.clearIntent).toHaveBeenCalledTimes(1);
  expect(restore.mock.calls[0][0]).toEqual({ content: 'Recover queued prompt' });
});
