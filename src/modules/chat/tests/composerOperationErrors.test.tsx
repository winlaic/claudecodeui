import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { HistoryOperationError } from '@/modules/chat/composer/HistoryOperationError';
import { NativeRunError } from '@/modules/chat/composer/NativeRunError';
import { MigrationOperationError } from '@/modules/chat/composer/MigrationOperationError';
import { ComposerOperationErrors } from '@/modules/chat/composer/ComposerOperationErrors';
import { api } from '@/shared/api';
import { readPendingHistoryEdit, reservePendingHistoryEdit } from '@/shared/chatDrafts';
import type { ServerEvent, SessionHistoryOperation, SessionMigrationOperation, SessionNativeRunOperation } from '@/shared/types';

vi.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});

const subscribe = () => () => {};
const response = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { headers: { 'Content-Type': 'application/json' } });
const historyOperation: SessionHistoryOperation = {
  operationId: 'history-op', sessionId: 'session-a', kind: 'edit-send', targetTurnId: 'turn-a', historyVersion: 1,
  status: 'applied', sendStatus: 'accepted', replacementInput: { content: 'Replacement prompt' }, restoredInput: { content: 'Original prompt' },
};

async function renderHistory(operation: SessionHistoryOperation) {
  vi.spyOn(api.sessionHistory, 'latest').mockResolvedValue(response(operation));
  const restore = vi.fn().mockResolvedValue(undefined);
  const view = render(<ComposerOperationErrors><HistoryOperationError sessionId="session-a" subscribe={subscribe} onRestore={restore} /></ComposerOperationErrors>);
  await act(async () => {});
  return { ...view, restore };
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

it('an accepted replacement clears its pending browser draft and leaves no success receipt or restore button', async () => {
  const pending = reservePendingHistoryEdit({ sessionId: 'session-a', targetTurnId: 'turn-a', historyVersion: 0, input: { content: 'Replacement prompt' } });
  const view = await renderHistory({ ...historyOperation, operationId: pending.operationId });
  await waitFor(() => expect(readPendingHistoryEdit('session-a')).toBeNull());
  expect(view.queryByRole('alert')).toBeNull();
  expect(view.queryByRole('button')).toBeNull();
  expect(view.restore).not.toHaveBeenCalled();
});

it('a confirmed revert leaves draft restoration to the existing composer flow', async () => {
  const view = await renderHistory({ ...historyOperation, kind: 'revert', replacementInput: undefined, sendStatus: undefined });
  expect(view.queryByRole('alert')).toBeNull();
  expect(view.restore).not.toHaveBeenCalled();
});

it('an applied edit with an uncertain send retains reconciliation and its recoverable input', async () => {
  const view = await renderHistory({ ...historyOperation, sendStatus: 'unknown', needsReconciliation: true });
  expect(view.getByRole('alert')).toBeTruthy();
  expect(view.getByRole('button', { name: 'historyOperation.reconcile' })).toBeTruthy();
  await act(async () => { fireEvent.click(view.getByRole('button', { name: 'historyOperation.restoreDraft' })); });
  expect(view.restore).toHaveBeenCalledWith(historyOperation.replacementInput);
});

it('a rejected replacement retains draft recovery after history was already reverted', async () => {
  const view = await renderHistory({ ...historyOperation, sendStatus: 'failed', error: 'Send was rejected' });
  expect(view.getByText('Send was rejected')).toBeTruthy();
  await act(async () => { fireEvent.click(view.getByRole('button', { name: 'historyOperation.restoreDraft' })); });
  expect(view.restore).toHaveBeenCalledWith(historyOperation.replacementInput);
});

it('successful history changes have no notice even when the receipt retains cancelled inputs', async () => {
  const view = await renderHistory({ ...historyOperation, cancelledQueuedInputs: [{ content: 'Unsent queued prompt' }] });
  expect(view.queryByRole('alert')).toBeNull();
  expect(view.queryByRole('button')).toBeNull();
  expect(view.restore).not.toHaveBeenCalled();
});

it('completed native model commands disappear after their durable receipt is loaded', async () => {
  const operation: SessionNativeRunOperation = { sessionId: 'session-a', operationId: 'compact-op', historyVersion: 0, status: 'completed', request: { kind: 'compact' } };
  vi.spyOn(api.sessionRuns, 'latest').mockResolvedValue(response(operation));
  const view = render(<ComposerOperationErrors><NativeRunError sessionId="session-a" subscribe={subscribe} /></ComposerOperationErrors>);
  await act(async () => {});
  expect(view.queryByRole('alert')).toBeNull();
});

it('completed migration disappears but a subsequently uncertain receipt still offers reconciliation', async () => {
  const operation: SessionMigrationOperation = { sessionId: 'session-a', operationId: 'migration-op', historyVersion: 0, status: 'applied' };
  const latest = vi.spyOn(api.sessionMigration, 'latest').mockResolvedValue(response(operation));
  const view = render(<ComposerOperationErrors><MigrationOperationError sessionId="session-a" subscribe={subscribe} /></ComposerOperationErrors>);
  await act(async () => {});
  expect(view.queryByRole('alert')).toBeNull();
  view.unmount(); latest.mockResolvedValue(response({ ...operation, needsReconciliation: true }));
  const uncertain = render(<ComposerOperationErrors><MigrationOperationError sessionId="session-a" subscribe={subscribe} /></ComposerOperationErrors>);
  await act(async () => {});
  expect(uncertain.getByRole('button', { name: 'historyOperation.reconcile' })).toBeTruthy();
});

it('normal running model work does not turn an in-flight receipt into an error notice', async () => {
  const operation: SessionNativeRunOperation = { sessionId: 'session-a', operationId: 'run-op', historyVersion: 0,
    status: 'running', needsReconciliation: true, request: { kind: 'compact' } };
  vi.spyOn(api.sessionRuns, 'latest').mockResolvedValue(response(operation));
  const view = render(<ComposerOperationErrors><NativeRunError sessionId="session-a" subscribe={subscribe} /></ComposerOperationErrors>);
  await act(async () => {});
  expect(view.queryByRole('alert')).toBeNull();
});

it('different failed operations share one native error bar and can be dismissed without changing receipts', async () => {
  vi.spyOn(api.sessionHistory, 'latest').mockResolvedValue(response({ ...historyOperation, sendStatus: 'failed', error: 'Replacement failed' }));
  vi.spyOn(api.sessionRuns, 'latest').mockResolvedValue(response({ sessionId: 'session-a', operationId: 'run-op', historyVersion: 0,
    status: 'failed', request: { kind: 'compact' }, error: 'Compaction failed' }));
  const view = render(<ComposerOperationErrors>
    <HistoryOperationError sessionId="session-a" subscribe={subscribe} onRestore={async () => {}} />
    <NativeRunError sessionId="session-a" subscribe={subscribe} />
  </ComposerOperationErrors>);
  await act(async () => {});
  expect(view.getAllByRole('alert')).toHaveLength(1);
  expect(view.getByText('Replacement failed')).toBeTruthy(); expect(view.getByText('Compaction failed')).toBeTruthy();
  fireEvent.click(view.getByRole('button', { name: 'operationError.dismiss' }));
  expect(view.queryByRole('alert')).toBeNull();
});

it('a freshly reserved edit stays silent until an actual failure reaches its receipt', async () => {
  vi.spyOn(api.sessionHistory, 'latest').mockResolvedValue(response(null));
  let receive!: (event: ServerEvent) => void;
  const listen = (listener: typeof receive) => { receive = listener; return () => {}; };
  const view = render(<ComposerOperationErrors><HistoryOperationError sessionId="session-a" subscribe={listen} onRestore={async () => {}} /></ComposerOperationErrors>);
  await act(async () => {});
  let pending!: ReturnType<typeof reservePendingHistoryEdit>;
  await act(async () => { pending = reservePendingHistoryEdit({ sessionId: 'session-a', targetTurnId: 'turn-a', historyVersion: 0, input: { content: 'Fresh edit' } }); });
  expect(view.queryByRole('alert')).toBeNull();
  await act(async () => { receive({ kind: 'history_operation', sessionId: 'session-a', operation: {
    ...historyOperation, operationId: pending.operationId, replacementInput: pending.input, sendStatus: 'pending',
  } }); });
  expect(view.queryByRole('alert')).toBeNull();
  await act(async () => { receive({ kind: 'history_operation', sessionId: 'session-a', operation: {
    ...historyOperation, operationId: pending.operationId, replacementInput: pending.input, sendStatus: 'failed', error: 'Fresh submission failed',
  } }); });
  expect(view.getByRole('alert')).toBeTruthy();
  expect(view.getByText('Fresh submission failed')).toBeTruthy();
});

it('request errors stay controlled by their native owner when the notice is dismissed', async () => {
  const dismiss = vi.fn();
  const view = render(<ComposerOperationErrors error="Native settings request failed" onDismissError={dismiss} />);
  expect(view.getByRole('alert')).toBeTruthy();
  fireEvent.click(view.getByRole('button', { name: 'operationError.dismiss' }));
  expect(dismiss).toHaveBeenCalledOnce();
  view.rerender(<ComposerOperationErrors />);
  expect(view.queryByRole('alert')).toBeNull();
});
