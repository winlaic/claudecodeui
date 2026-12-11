import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useTranscriptViewScope } from '@/modules/chat/hooks/useTranscriptViewScope';

afterEach(() => vi.useRealTimers());

it('a previous visit loses ownership even after returning to the same conversation', () => {
  vi.useFakeTimers();
  const hook = renderHook(({ id }) => useTranscriptViewScope('project', id, true), { initialProps: { id: 'a' } });
  const ownsFirstVisit = hook.result.current.capture();
  const scroll = vi.fn();
  act(() => hook.result.current.defer(scroll, 50));
  hook.rerender({ id: 'b' }); hook.rerender({ id: 'a' });
  act(() => vi.advanceTimersByTime(100));
  expect(ownsFirstVisit()).toBe(false);
  expect(scroll).not.toHaveBeenCalled();
  expect(hook.result.current.capture()()).toBe(true);
});

it('hidden views cancel scrolling while retaining ownership of their data', () => {
  vi.useFakeTimers();
  const hook = renderHook(({ active }) => useTranscriptViewScope('project', 'a', active), { initialProps: { active: true } });
  const ownsData = hook.result.current.capture();
  const scroll = vi.fn();
  act(() => hook.result.current.defer(scroll, 50));
  hook.rerender({ active: false });
  act(() => vi.advanceTimersByTime(100));
  expect(ownsData()).toBe(true); expect(scroll).not.toHaveBeenCalled();
  hook.rerender({ active: true });
  act(() => { hook.result.current.defer(scroll, 50); vi.advanceTimersByTime(100); });
  expect(scroll).toHaveBeenCalledOnce();
});
