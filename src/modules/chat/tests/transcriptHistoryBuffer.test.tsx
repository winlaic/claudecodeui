import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useTranscriptHistoryBuffer } from '@/modules/chat/hooks/useTranscriptHistoryBuffer';
import type { ChatMessage } from '@/shared/types';

const resizeCallbacks: ResizeObserverCallback[] = [];
const disconnect = vi.fn();
const message = (id: string): ChatMessage => ({ id, type: 'assistant', content: id, timestamp: new Date('2026-12-13T00:00:00Z') });

function fixture(contentHeight = 300, top = Math.max(0, contentHeight - 752)) {
  const element = document.createElement('div');
  const row = document.createElement('div');
  row.dataset.messageIds = '["latest"]';
  element.appendChild(row);
  element.style.scrollPaddingTop = '60px';
  element.style.scrollPaddingBottom = '100px';
  element.scrollTop = top;
  const size = { width: 768, height: 752, contentHeight };
  Object.defineProperties(element, {
    clientWidth: { get: () => size.width }, clientHeight: { get: () => size.height },
    scrollHeight: { get: () => Math.max(size.height, size.contentHeight) },
  });
  element.getBoundingClientRect = () => new DOMRect(0, 0, size.width, size.height);
  row.getBoundingClientRect = () => new DOMRect(0, 60 - element.scrollTop, size.width, 100);
  const loadPage = vi.fn(async () => true);
  const canLoadPage = vi.fn(() => true);
  const options = { containerRef: { current: element }, viewKey: 'project:a', historyKey: 'page-1', messages: [message('latest')],
    enabled: true, busy: false, canLoadPage, loadPage };
  const notify = () => act(() => resizeCallbacks.at(-1)?.([], {} as ResizeObserver));
  return { options, size, loadPage, canLoadPage, notify };
}

beforeEach(() => {
  resizeCallbacks.length = 0; disconnect.mockClear();
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { resizeCallbacks.push(callback); }
    observe() {} disconnect = disconnect;
  });
});
afterEach(() => vi.unstubAllGlobals());

it('fills a short first page without requiring upward input', () => {
  const { options, loadPage, notify } = fixture();
  renderHook(() => useTranscriptHistoryBuffer(options));
  expect(loadPage).toHaveBeenCalledExactlyOnceWith(options.containerRef.current);
  for (let index = 0; index < 5; index++) notify();
  expect(loadPage).toHaveBeenCalledOnce();
});

it('preloads a scrollable page with more than one but less than two reading viewports buffered', () => {
  const { options, loadPage } = fixture(3000, 900);
  renderHook(() => useTranscriptHistoryBuffer(options));
  expect(options.containerRef.current.scrollTop).toBeGreaterThan(100);
  expect(loadPage).toHaveBeenCalledOnce();
});

it('does not load when two full reading viewports are already buffered', () => {
  const { options, loadPage, notify } = fixture(3000, 1184);
  renderHook(() => useTranscriptHistoryBuffer(options));
  notify();
  expect(loadPage).not.toHaveBeenCalled();
});

it('checks scroll input, and permits re-entry into the buffer after leaving it', async () => {
  const { options, loadPage } = fixture(3000, 1600);
  const { result } = renderHook(() => useTranscriptHistoryBuffer(options));
  options.containerRef.current.scrollTop = 500;
  await act(async () => { await result.current(); await result.current(); });
  expect(loadPage).toHaveBeenCalledOnce();
  options.containerRef.current.scrollTop = 1600;
  await act(async () => { await result.current(); });
  options.containerRef.current.scrollTop = 500;
  await act(async () => { await result.current(); });
  expect(loadPage).toHaveBeenCalledTimes(2);
});

it('continues after an older page commits until the buffer reaches two reading viewports', () => {
  const { options, loadPage } = fixture(2000, 100);
  const { rerender } = renderHook(props => useTranscriptHistoryBuffer(props), { initialProps: options });
  rerender({ ...options, busy: true });
  options.containerRef.current.scrollTop = 300;
  const next = { ...options, historyKey: 'page-2', messages: [message('older'), ...options.messages] };
  rerender(next);
  expect(loadPage).toHaveBeenCalledTimes(2);
  options.containerRef.current.scrollTop = 1600;
  rerender({ ...next, historyKey: 'page-3', messages: [message('oldest'), ...next.messages] });
  expect(loadPage).toHaveBeenCalledTimes(2);
});

it('uses cursor progress to continue across a page containing no visible messages', () => {
  const { options, loadPage } = fixture();
  const { rerender } = renderHook(props => useTranscriptHistoryBuffer(props), { initialProps: options });
  rerender({ ...options, busy: true });
  rerender({ ...options, historyKey: 'page-2' });
  expect(loadPage).toHaveBeenCalledTimes(2);
});

it('does not loop on failed/no-progress pages or on appended streaming messages', () => {
  const { options, loadPage, notify } = fixture();
  loadPage.mockResolvedValue(false);
  const { rerender } = renderHook(props => useTranscriptHistoryBuffer(props), { initialProps: options });
  rerender({ ...options, busy: true });
  rerender({ ...options, messages: [message('latest')] });
  rerender({ ...options, messages: [message('latest'), message('streaming')] });
  notify();
  expect(loadPage).toHaveBeenCalledOnce();
});

it('allows explicit retry while respecting the live request and commit lock', async () => {
  const { options, loadPage, canLoadPage } = fixture();
  const { result } = renderHook(() => useTranscriptHistoryBuffer(options));
  canLoadPage.mockReturnValue(false);
  await act(async () => { await result.current(true); });
  expect(loadPage).toHaveBeenCalledOnce();
  canLoadPage.mockReturnValue(true);
  await act(async () => { await result.current(true); });
  expect(loadPage).toHaveBeenCalledTimes(2);
});

it('does not record a page attempt while search, restoration or a commit owns loading', () => {
  const { options, loadPage, canLoadPage, notify } = fixture();
  canLoadPage.mockReturnValue(false);
  renderHook(() => useTranscriptHistoryBuffer(options));
  expect(loadPage).not.toHaveBeenCalled();
  canLoadPage.mockReturnValue(true); notify();
  expect(loadPage).toHaveBeenCalledOnce();
});

it('rechecks after viewport growth, width changes and asynchronous layout changes', () => {
  const { options, size, loadPage, notify } = fixture(3000, 1600);
  renderHook(() => useTranscriptHistoryBuffer(options));
  expect(loadPage).not.toHaveBeenCalled();
  size.height = 1100; notify();
  expect(loadPage).toHaveBeenCalledOnce();
  notify(); expect(loadPage).toHaveBeenCalledOnce();
  size.width = 820; notify();
  expect(loadPage).toHaveBeenCalledTimes(2);
});

it('respects loading, exhausted or hidden views without consuming an attempt', () => {
  const { options, size, loadPage, notify } = fixture();
  const { rerender } = renderHook(props => useTranscriptHistoryBuffer(props), { initialProps: { ...options, busy: true } });
  expect(loadPage).not.toHaveBeenCalled();
  rerender({ ...options, enabled: false });
  size.width = 0; size.height = 0;
  rerender(options); notify();
  expect(loadPage).not.toHaveBeenCalled();
  size.width = 768; size.height = 752; notify();
  expect(loadPage).toHaveBeenCalledOnce();
});

it('isolates views and ignores queued callbacks from a disconnected observer', async () => {
  const { options, loadPage } = fixture();
  const { result, rerender, unmount } = renderHook(props => useTranscriptHistoryBuffer(props), { initialProps: options });
  const oldRequest = result.current;
  const oldObserver = resizeCallbacks[0];
  rerender({ ...options, viewKey: 'project:b' });
  expect(loadPage).toHaveBeenCalledTimes(2);
  await act(async () => { oldObserver([], {} as ResizeObserver); await oldRequest(true); });
  expect(loadPage).toHaveBeenCalledTimes(2);
  expect(disconnect).toHaveBeenCalledOnce();
  unmount(); expect(disconnect).toHaveBeenCalledTimes(2);
});
