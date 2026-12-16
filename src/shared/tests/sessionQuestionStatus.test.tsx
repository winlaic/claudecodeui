import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';

import { SessionProtectionProvider, useBusySessionIdSet, usePendingQuestionSessionIdSet } from '@/shared/context/SessionProtectionContext';
import type { ServerEvent, SubscribeServerEvents } from '@/shared/types';

const request = vi.hoisted(() => vi.fn());
vi.mock('@/shared/api', () => ({ api: { runningSessions: request } }));
const listeners = new Set<(event: ServerEvent) => void>();
const subscribe: SubscribeServerEvents = listener => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const response = (pendingQuestionSessionIds: string[]) => ({ ok: true, json: async () => ({ data: { sessions: [], pendingQuestionSessionIds } }) });
function Probe() {
  const pending = usePendingQuestionSessionIdSet();
  const busy = useBusySessionIdSet();
  return <output data-testid="status">{JSON.stringify({ pending: [...pending], busy: [...busy] })}</output>;
}
beforeEach(() => { request.mockReset(); listeners.clear(); localStorage.clear(); });

test('restores unanswered questions from an unopened idle session independently of working status', async () => {
  request.mockResolvedValue(response(['unopened']));
  render(<SessionProtectionProvider subscribe={subscribe}><Probe /></SessionProtectionProvider>);
  await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('{"pending":["unopened"],"busy":[]}'));
});

test('question changes refresh committed state and an older snapshot cannot overwrite a newer answer', async () => {
  let finishOlder!: (value: ReturnType<typeof response>) => void;
  request.mockResolvedValueOnce(response(['old'])).mockImplementationOnce(() => new Promise(resolve => { finishOlder = resolve; }))
    .mockResolvedValueOnce(response(['new']));
  render(<SessionProtectionProvider subscribe={subscribe}><Probe /></SessionProtectionProvider>);
  await waitFor(() => expect(screen.getByTestId('status').textContent).toContain('old'));
  act(() => { for (const listener of listeners) listener({ kind: 'async_question' }); });
  act(() => { for (const listener of listeners) listener({ kind: 'permission_resolved' }); });
  await waitFor(() => expect(screen.getByTestId('status').textContent).toContain('new'));
  await act(async () => { finishOlder(response(['old'])); });
  expect(screen.getByTestId('status').textContent).toBe('{"pending":["new"],"busy":[]}');
});

test('reconnection restores questions missed while offline', async () => {
  request.mockResolvedValueOnce(response([])).mockResolvedValueOnce(response(['restored']));
  render(<SessionProtectionProvider subscribe={subscribe}><Probe /></SessionProtectionProvider>);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  act(() => { for (const listener of listeners) listener({ kind: 'websocket_reconnected' }); });
  await waitFor(() => expect(screen.getByTestId('status').textContent).toContain('restored'));
});
