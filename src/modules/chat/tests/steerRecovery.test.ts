import { act, renderHook } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import { useSteerRecovery } from '@/modules/chat/hooks/useSteerRecovery';
import type { PendingChatInput } from '@/shared/types';

type Props = Parameters<typeof useSteerRecovery>[0];
const message: PendingChatInput = { sessionKey: 'A', messageId: 'input-A', content: 'Continue', status: 'unknown', attachments: [], uploadedAttachments: [] };
const initial = (retry: Props['retry']): Props => ({ pending: [message], sessionKey: 'A', isLoading: true, isConnected: true, expectedTurnId: 'turn-1', retry });

test('unknown receipts wait for explicit retry even across native state changes', () => {
  const retry = vi.fn();
  const props = initial(retry);
  const view = renderHook(useSteerRecovery, { initialProps: props });
  expect(retry).not.toHaveBeenCalled();
  view.rerender({ ...props, pending: [{ ...message }] });
  expect(retry).not.toHaveBeenCalled();
  view.rerender({ ...props, expectedTurnId: 'turn-2' });
  expect(retry).not.toHaveBeenCalled();
  view.rerender({ ...props, expectedTurnId: 'turn-2', isLoading: false });
  expect(retry).not.toHaveBeenCalled();
});

test('an unacknowledged input reconciles after reconnect without replaying on ordinary renders', () => {
  const retry = vi.fn();
  const props: Props = { ...initial(retry), pending: [{ ...message, status: 'sending' }] };
  const empty: Props = { ...props, pending: [] };
  const view = renderHook(useSteerRecovery, { initialProps: empty });
  view.rerender(props);
  expect(retry).not.toHaveBeenCalled();
  view.rerender({ ...props, isConnected: false });
  view.rerender(props);
  expect(retry).toHaveBeenCalledTimes(1);
  view.rerender({ ...props });
  expect(retry).toHaveBeenCalledTimes(1);
});

test('accepted inputs wait for delivery during their turn, then reconcile at idle', () => {
  const retry = vi.fn();
  const props: Props = { ...initial(retry), pending: [{ ...message, status: 'accepted' }] };
  const empty: Props = { ...props, pending: [] };
  const view = renderHook(useSteerRecovery, { initialProps: empty });
  view.rerender(props);
  expect(retry).not.toHaveBeenCalled();
  view.rerender({ ...props, isLoading: false });
  expect(retry).toHaveBeenCalledTimes(1);
});

test('recovery isolates conversations and retires state when receipt removes an input', () => {
  const retry = vi.fn();
  const props = { ...initial(retry), pending: [{ ...message, status: 'accepted' as const }], isLoading: false };
  const otherSession: Props = { ...props, sessionKey: 'B' };
  const view = renderHook(useSteerRecovery, { initialProps: otherSession });
  expect(retry).not.toHaveBeenCalled();
  view.rerender(props);
  expect(retry).toHaveBeenCalledTimes(1);
  act(() => view.rerender({ ...props, pending: [] }));
  view.rerender(props);
  expect(retry).toHaveBeenCalledTimes(2);
});
