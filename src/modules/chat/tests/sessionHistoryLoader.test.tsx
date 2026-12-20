import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { useSessionHistoryLoader } from '@/modules/chat/hooks/useSessionHistoryLoader';
import type { SessionSlot } from '@/shared/types';

const slot = (error?: string) => ({ status: error ? 'error' : 'idle', fetchedAt: error ? 0 : 1, error }) as SessionSlot;

it('reuses hydrated history on return while an explicit retry still fetches a new page', async () => {
  const cached = slot(); const refreshed = slot();
  const fetch = vi.fn(async () => refreshed); const onLoaded = vi.fn();
  const hook = renderHook(() => useSessionHistoryLoader('a', true, fetch));
  await act(async () => hook.result.current.load('a', onLoaded, () => true, cached));
  expect(fetch).not.toHaveBeenCalled();
  expect(onLoaded).toHaveBeenLastCalledWith(cached);
  expect(hook.result.current.loading).toBe(false);
  await act(async () => hook.result.current.reload('a', onLoaded, () => true));
  expect(fetch).toHaveBeenCalledOnce();
  expect(onLoaded).toHaveBeenLastCalledWith(refreshed);
});

it('a previous conversation response cannot end the next conversation loading indicator', async () => {
  const finish = new Map<string, (value: SessionSlot) => void>();
  const fetch = vi.fn((id: string) => new Promise<SessionSlot>((resolve) => finish.set(id, resolve)));
  const onLoaded = vi.fn();
  const hook = renderHook(({ id }) => useSessionHistoryLoader(id, true, fetch), { initialProps: { id: 'a' } });
  let first!: Promise<void>; let second!: Promise<void>;
  act(() => { first = hook.result.current.load('a', onLoaded, () => true); });
  hook.rerender({ id: 'b' });
  act(() => { second = hook.result.current.load('b', onLoaded, () => true); });
  await act(async () => { finish.get('a')!(slot()); await first; });
  expect(hook.result.current.loading).toBe(true); expect(onLoaded).not.toHaveBeenCalled();
  await act(async () => { finish.get('b')!(slot()); await second; });
  expect(hook.result.current.loading).toBe(false); expect(onLoaded).toHaveBeenCalledOnce();
});

it('returning to an in-flight conversation reuses its request but gives the current view its own completion', async () => {
  let finish!: (value: SessionSlot) => void;
  const fetch = vi.fn(() => new Promise<SessionSlot>((resolve) => { finish = resolve; }));
  const hook = renderHook(({ id }) => useSessionHistoryLoader(id, true, fetch), { initialProps: { id: 'a' } });
  const oldLoaded = vi.fn(); const currentLoaded = vi.fn();
  let first!: Promise<void>; let current!: Promise<void>;
  act(() => { first = hook.result.current.load('a', oldLoaded, () => true); });
  hook.rerender({ id: 'b' }); hook.rerender({ id: 'a' });
  act(() => { current = hook.result.current.load('a', currentLoaded, () => true); });
  await act(async () => { finish(slot()); await Promise.all([first, current]); });
  expect(fetch).toHaveBeenCalledOnce(); expect(oldLoaded).not.toHaveBeenCalled(); expect(currentLoaded).toHaveBeenCalledOnce();
});

it('a failed load exposes a retryable error and never reports an empty page as loaded', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(slot('Network timed out')).mockResolvedValueOnce(slot());
  const onLoaded = vi.fn();
  const hook = renderHook(() => useSessionHistoryLoader('a', true, fetch));
  await act(async () => hook.result.current.load('a', onLoaded, () => true));
  expect(hook.result.current.error).toBe('Network timed out'); expect(hook.result.current.loading).toBe(false); expect(onLoaded).not.toHaveBeenCalled();
  await act(async () => hook.result.current.reload('a', onLoaded, () => true));
  expect(hook.result.current.error).toBeNull(); expect(onLoaded).toHaveBeenCalledOnce();
});
