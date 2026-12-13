import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';

import { getIntrinsicMessageKey } from '@/modules/chat/utils/messageKeys';
import type { ChatMessage } from '@/shared/types';
import { getScrollReadingHeight } from '@/shared/utils';

type Options = {
  containerRef: RefObject<HTMLDivElement | null>;
  viewKey: string;
  messages: readonly ChatMessage[];
  enabled: boolean;
  busy: boolean;
  loadPage: (container: HTMLDivElement) => Promise<boolean>;
};

/** Session state uses layout measurements to fill short pages; its existing loader and scroll controller retain request/position ownership. */
export function useTranscriptViewportFill({ containerRef, viewKey, messages, enabled, busy, loadPage }: Options) {
  // Deduplicate layout notifications for the same history and viewport, including responses with no progress.
  const lastAttempt = useRef<{ viewKey: string; firstKey: string | null; count: number; width: number; height: number } | null>(null);
  const firstKey = messages.length ? getIntrinsicMessageKey(messages[0]) : null;
  const count = messages.length;

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!enabled || busy || !container) return;
    const check = () => {
      const width = container.clientWidth;
      const height = getScrollReadingHeight(container);
      // scrollHeight is at least clientHeight even when content occupies only a fraction of the viewport.
      if (width <= 0 || height <= 0 || container.scrollHeight > container.clientHeight) return;
      const previous = lastAttempt.current;
      if (previous?.viewKey === viewKey && previous.firstKey === firstKey && previous.count === count
        && previous.width === width && previous.height === height) return;
      lastAttempt.current = { viewKey, firstKey, count, width, height };
      void loadPage(container).catch(error => console.error('Error filling transcript viewport:', error));
    };
    // The transcript boundary has already positioned this DOM commit; no synthetic scroll event is needed.
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(check);
    observer.observe(container);
    for (const child of container.children) observer.observe(child);
    return () => observer.disconnect();
  }, [busy, containerRef, count, enabled, firstKey, loadPage, viewKey]);
}
