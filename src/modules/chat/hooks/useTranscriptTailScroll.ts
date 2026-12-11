import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';

/** Chat session state follows the current transcript's tail as lazy rows and images finish layout, until user intent or history navigation takes ownership. */
export function useTranscriptTailScroll({ containerRef, projectId, sessionId, isActive, loading, rowCount, canFollow, scrollToBottom }: {
  containerRef: RefObject<HTMLDivElement>;
  projectId: string | null;
  sessionId: string | null;
  isActive: boolean;
  loading: boolean;
  rowCount: number;
  canFollow: () => boolean;
  scrollToBottom: () => void;
}) {
  // Geometry callbacks read current intent without rebuilding the observer on every scroll.
  const follow = useRef({ canFollow, scrollToBottom });
  useLayoutEffect(() => { follow.current = { canFollow, scrollToBottom }; }, [canFollow, scrollToBottom]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || !isActive || loading || !rowCount) return;
    let disposed = false;
    const update = () => {
      if (!disposed && follow.current.canFollow()) follow.current.scrollToBottom();
    };
    // Position the loaded first page during layout, before native scroll events can reach pagination.
    update();
    // Child mount effects can change geometry after this layout pass.
    const frame = requestAnimationFrame(update);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(container);
    for (const child of container.children) observer?.observe(child);
    return () => { disposed = true; cancelAnimationFrame(frame); observer?.disconnect(); };
  }, [containerRef, isActive, loading, projectId, rowCount, sessionId]);
}
