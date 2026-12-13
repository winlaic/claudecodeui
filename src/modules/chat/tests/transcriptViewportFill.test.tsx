import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useTranscriptViewportFill } from '@/modules/chat/hooks/useTranscriptViewportFill';
import type { ChatMessage } from '@/shared/types';

const resizeCallbacks: ResizeObserverCallback[] = [];
const disconnect = vi.fn();
const message = (id: string): ChatMessage => ({ id, type: 'assistant', content: id, timestamp: new Date('2026-12-13T00:00:00Z') });

function fixture(contentHeight = 300) {
  const element = document.createElement('div');
  element.appendChild(document.createElement('div'));
  const size = { width: 768, height: 752, contentHeight };
  Object.defineProperties(element, {
    clientWidth: { get: () => size.width },
    clientHeight: { get: () => size.height },
    scrollHeight: { get: () => Math.max(size.height, size.contentHeight) },
  });
  const loadPage = vi.fn(async () => true);
  const options = { containerRef: { current: element }, viewKey: 'project:a', messages: [message('latest')], enabled: true, busy: false, loadPage };
  const notify = () => act(() => resizeCallbacks.at(-1)?.([], {} as ResizeObserver));
  return { options, size, loadPage, notify };
}

beforeEach(() => {
  resizeCallbacks.length = 0; disconnect.mockClear();
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { resizeCallbacks.push(callback); }
    observe() {} disconnect = disconnect;
  });
});
afterEach(() => vi.unstubAllGlobals());

it('requests one page immediately when content is shorter than the viewport', () => {
  const { options, loadPage, notify } = fixture();
  renderHook(() => useTranscriptViewportFill(options));
  expect(loadPage).toHaveBeenCalledExactlyOnceWith(options.containerRef.current);
  for (let index = 0; index < 5; index++) notify();
  expect(loadPage).toHaveBeenCalledOnce();
});

it('leaves a scrollable first page to the normal scroll/gesture pagination path', () => {
  const { options, loadPage, notify } = fixture(753);
  renderHook(() => useTranscriptViewportFill(options));
  notify();
  expect(loadPage).not.toHaveBeenCalled();
});

it('continues after committed older messages, then stops when content becomes scrollable', () => {
  const { options, size, loadPage } = fixture();
  const { rerender } = renderHook(props => useTranscriptViewportFill(props), { initialProps: options });
  rerender({ ...options, busy: true });
  expect(loadPage).toHaveBeenCalledOnce();
  const next = { ...options, messages: [message('older'), ...options.messages] };
  rerender(next);
  expect(loadPage).toHaveBeenCalledTimes(2);
  size.contentHeight = 900;
  rerender({ ...next, messages: [message('oldest'), ...next.messages] });
  expect(loadPage).toHaveBeenCalledTimes(2);
});

it('does not retry the same page when a response makes no progress or replaces equivalent records', () => {
  const { options, loadPage, notify } = fixture();
  loadPage.mockResolvedValue(false);
  const { rerender } = renderHook(props => useTranscriptViewportFill(props), { initialProps: options });
  rerender({ ...options, busy: true });
  rerender({ ...options, messages: [message('latest')] });
  notify();
  expect(loadPage).toHaveBeenCalledOnce();
});

it('rechecks a growing viewport or asynchronously shrinking content without requiring scrolling', () => {
  const { options, size, loadPage, notify } = fixture(900);
  renderHook(() => useTranscriptViewportFill(options));
  expect(loadPage).not.toHaveBeenCalled();
  size.height = 1100; notify();
  expect(loadPage).toHaveBeenCalledOnce();
  notify(); expect(loadPage).toHaveBeenCalledOnce();
  size.width = 820; size.contentHeight = 250; notify();
  expect(loadPage).toHaveBeenCalledTimes(2);
});

it('waits for loading to finish and respects disabled, exhausted or hidden views', () => {
  const { options, size, loadPage, notify } = fixture();
  const { rerender } = renderHook(props => useTranscriptViewportFill(props), { initialProps: { ...options, busy: true } });
  expect(loadPage).not.toHaveBeenCalled();
  rerender({ ...options, enabled: false });
  expect(loadPage).not.toHaveBeenCalled();
  size.width = 0; size.height = 0;
  rerender(options); notify();
  expect(loadPage).not.toHaveBeenCalled();
  size.width = 768; size.height = 752; notify();
  expect(loadPage).toHaveBeenCalledOnce();
});

it('keeps attempts isolated by conversation and disconnects old observers', () => {
  const { options, loadPage } = fixture();
  const { rerender, unmount } = renderHook(props => useTranscriptViewportFill(props), { initialProps: options });
  rerender({ ...options, viewKey: 'project:b' });
  expect(loadPage).toHaveBeenCalledTimes(2);
  expect(disconnect).toHaveBeenCalledOnce();
  unmount();
  expect(disconnect).toHaveBeenCalledTimes(2);
});
