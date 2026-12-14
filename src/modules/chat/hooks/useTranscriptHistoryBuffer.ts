import { useCallback, useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';

import { getIntrinsicMessageKey } from '@/modules/chat/utils/messageKeys';
import type { ChatMessage } from '@/shared/types';
import { getScrollReadingBounds } from '@/shared/utils';

type Options = {
  containerRef: RefObject<HTMLDivElement | null>;
  viewKey: string;
  messages: readonly ChatMessage[];
  /** The older-page cursor (or offset) distinguishes progress even when a page contains no visible messages. */
  historyKey: string;
  enabled: boolean;
  busy: boolean;
  canLoadPage: () => boolean;
  loadPage: (container: HTMLDivElement) => Promise<boolean>;
};

const HISTORY_BUFFER_VIEWPORTS = 2;

/** Session state keeps two reading viewports of history above the reader; its loader and scroll controller retain request/position ownership. */
export function useTranscriptHistoryBuffer({ containerRef, viewKey, messages, historyKey, enabled, busy, canLoadPage, loadPage }: Options) {
  // A failed/no-progress page must not loop on layout, streaming or duplicate scroll notifications.
  const lastAttempt = useRef<{ viewKey: string; historyKey: string; firstKey: string | null; width: number; height: number } | null>(null);
  // A queued observer or retained callback must not load the conversation that has already been replaced.
  const currentView = useRef(viewKey);
  useLayoutEffect(() => { currentView.current = viewKey; }, [viewKey]);
  const firstKey = messages.length ? getIntrinsicMessageKey(messages[0]) : null;

  const requestBufferPage = useCallback((retry = false): Promise<boolean> => {
    const container = containerRef.current;
    if (currentView.current !== viewKey || !enabled || busy || !container || !canLoadPage()) return Promise.resolve(false);
    const width = container.clientWidth;
    const { topInset, height } = getScrollReadingBounds(container);
    if (width <= 0 || height <= 0) return Promise.resolve(false);
    const firstRow = container.querySelector<HTMLElement>('[data-message-ids]');
    const readingTop = container.getBoundingClientRect().top + container.clientTop + topInset;
    // Measure actual messages above the reading viewport, excluding header and loading-affordance space.
    const bufferHeight = firstRow ? Math.max(0, readingTop - firstRow.getBoundingClientRect().top) : 0;
    if (bufferHeight >= height * HISTORY_BUFFER_VIEWPORTS) {
      lastAttempt.current = null;
      return Promise.resolve(false);
    }
    const previous = lastAttempt.current;
    if (!retry && previous?.viewKey === viewKey && previous.historyKey === historyKey && previous.firstKey === firstKey
      && previous.width === width && previous.height === height) return Promise.resolve(false);
    lastAttempt.current = { viewKey, historyKey, firstKey, width, height };
    return loadPage(container).catch(error => {
      console.error('Error replenishing transcript history buffer:', error);
      return false;
    });
  }, [busy, canLoadPage, containerRef, enabled, firstKey, historyKey, loadPage, viewKey]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!enabled || busy || !container) return;
    let active = true;
    const check = () => { if (active) void requestBufferPage(); };
    // The transcript boundary has already positioned this DOM commit; no synthetic scroll event is needed.
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(check);
    observer.observe(container);
    for (const child of container.children) observer.observe(child);
    return () => { active = false; observer.disconnect(); };
  }, [busy, containerRef, enabled, requestBufferPage]);

  return requestBufferPage;
}
