import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useTranscriptTailScroll } from '@/modules/chat/hooks/useTranscriptTailScroll';

afterEach(() => vi.unstubAllGlobals());

it('late content layout follows the latest message until the user scrolls up', () => {
  let resize!: () => void; let frame!: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frame = callback; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback; }
    observe() {} disconnect() {}
  });
  const container = document.createElement('div');
  container.appendChild(document.createElement('div'));
  let userScrolledUp = false;
  const scroll = vi.fn();
  renderHook(() => useTranscriptTailScroll({ containerRef: { current: container }, projectId: 'p', sessionId: 'a',
    isActive: true, loading: false, rowCount: 20, canFollow: () => !userScrolledUp, scrollToBottom: scroll }));
  act(() => frame(0));
  expect(scroll).toHaveBeenCalledOnce();
  act(() => resize());
  expect(scroll).toHaveBeenCalledTimes(2);
  userScrolledUp = true;
  act(() => resize());
  expect(scroll).toHaveBeenCalledTimes(2);
});

it('a queued geometry callback from the previous conversation cannot scroll the current view', () => {
  const callbacks: Array<() => void> = [];
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { callbacks.push(callback); }
    observe() {} disconnect() {}
  });
  const containerRef = { current: document.createElement('div') };
  const scroll = vi.fn();
  const hook = renderHook(({ id }) => useTranscriptTailScroll({ containerRef, projectId: 'p', sessionId: id,
    isActive: true, loading: false, rowCount: 20, canFollow: () => true, scrollToBottom: scroll }), { initialProps: { id: 'a' } });
  hook.rerender({ id: 'b' });
  act(() => callbacks[0]());
  expect(scroll).not.toHaveBeenCalled();
  act(() => callbacks[1]());
  expect(scroll).toHaveBeenCalledOnce();
});
