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

function localRow(id: string, keepVisible = false) {
  return { id, card: <span>Local {id} queued prompt</span>, keepVisible };
}

it('folds the deduplicated native and local inputs together and restores their order on expansion', () => {
  const state = queue();
  const rows = [localRow('first-client'), localRow('third'), localRow('fourth')];
  const view = render(<ComposerOperationErrors><NativeQueueInputs sessionId="session-a" queue={state}
    localRows={rows} onRestore={vi.fn()} /></ComposerOperationErrors>);
  const mounted = () => view.getAllByText(/queued prompt$/).map(node => node.textContent);
  const latest = ['Local first-client queued prompt', 'Local third queued prompt', 'Local fourth queued prompt'];
  expect(mounted()).toEqual(latest);
  expect(view.getAllByRole('button')).toHaveLength(1);
  fireEvent.click(view.getByRole('button', { name: 'submissionQueue.expandQueue', expanded: false }));
  expect(mounted()).toEqual(['Second queued prompt', ...latest]);
  expect(view.getAllByRole('button')).toHaveLength(1);
  fireEvent.click(view.getByRole('button', { name: 'submissionQueue.collapseQueue', expanded: true }));
  expect(mounted()).toEqual(latest);
});

it.each(['failed', 'unknown'] as const)('keeps the %s native head actionable beside the newest two inputs', status => {
  const state = queue();
  state.data!.operations = [{ operationId: 'start-first', sessionId: 'session-a', kind: 'start', queuedInputId: 'first', status }];
  const view = render(<ComposerOperationErrors><NativeQueueInputs sessionId="session-a" queue={state}
    localRows={[localRow('third'), localRow('fourth'), localRow('fifth')]} onRestore={vi.fn()} /></ComposerOperationErrors>);
  expect(view.getAllByText(/queued prompt$/).map(node => node.textContent)).toEqual([
    'First queued prompt', 'Local fourth queued prompt', 'Local fifth queued prompt',
  ]);
  const action = status === 'failed' ? 'submissionQueue.failureActions' : 'submissionQueue.checkReceipt';
  expect(view.getByRole('button', { name: action })).toBeTruthy();
  expect(view.getByRole('button', { name: 'submissionQueue.expandQueue', expanded: false })).toBeTruthy();
});

it('retains an older local input marked for recovery ahead of the latest two rows', () => {
  const state = queue();
  const view = render(<ComposerOperationErrors><NativeQueueInputs sessionId="session-a" queue={state}
    localRows={[localRow('blocked', true), localRow('next'), localRow('later'), localRow('last')]} onRestore={vi.fn()} /></ComposerOperationErrors>);
  expect(view.getAllByText(/queued prompt$/).map(node => node.textContent)).toEqual([
    'Local blocked queued prompt', 'Local later queued prompt', 'Local last queued prompt',
  ]);
});

it('resets expansion when the combined queue shrinks to three and later grows again', () => {
  const state = queue();
  const rows = [localRow('third'), localRow('fourth')];
  const inputs = (count: number) => <ComposerOperationErrors><NativeQueueInputs sessionId="session-a" queue={state}
    localRows={rows.slice(0, count)} onRestore={vi.fn()} /></ComposerOperationErrors>;
  const view = render(inputs(2));
  fireEvent.click(view.getByRole('button', { name: 'submissionQueue.expandQueue', expanded: false }));
  expect(view.getAllByText(/queued prompt$/)).toHaveLength(4);
  view.rerender(inputs(1));
  expect(view.getAllByText(/queued prompt$/)).toHaveLength(3);
  expect(view.queryByRole('button')).toBeNull();
  view.rerender(inputs(2));
  expect(view.getByRole('button', { name: 'submissionQueue.expandQueue', expanded: false })).toBeTruthy();
  expect(view.getAllByText(/queued prompt$/).map(node => node.textContent)).toEqual([
    'Second queued prompt', 'Local third queued prompt', 'Local fourth queued prompt',
  ]);
});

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
  expect(view.getByRole('status').textContent).toBe('submissionQueue.failed');
  expect(view.getByText('Queue request failed').closest('details')?.open).toBe(false);
  await act(async () => fireEvent.click(view.getByRole('button', { name: 'submissionQueue.withdraw' })));
  expect(state.cancelIntent).toHaveBeenCalledTimes(1);
  expect(state.clearIntent).toHaveBeenCalledTimes(1);
  expect(restore.mock.calls[0][0]).toEqual({ content: 'Recover queued prompt' });
});
