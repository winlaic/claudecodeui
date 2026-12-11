import { useCallback, useRef } from 'react';
import type { TouchEventHandler, WheelEventHandler } from 'react';

/** ChatMessagesPane recognizes explicit upward input even when a short transcript cannot emit a native scroll event. */
export function useTranscriptScrollGestures(onScrollUp: () => void) {
  // Finger movement toward the bottom of the screen requests older content; retain its previous position to identify direction.
  const touchY = useRef<number | null>(null);
  const onWheel = useCallback<WheelEventHandler<HTMLDivElement>>((event) => {
    if (event.deltaY < 0) onScrollUp();
  }, [onScrollUp]);
  const onTouchStart = useCallback<TouchEventHandler<HTMLDivElement>>((event) => {
    touchY.current = event.touches.length === 1 ? event.touches[0].clientY : null;
  }, []);
  const onTouchMove = useCallback<TouchEventHandler<HTMLDivElement>>((event) => {
    const previousY = touchY.current;
    const nextY = event.touches.length === 1 ? event.touches[0].clientY : null;
    touchY.current = nextY;
    if (previousY !== null && nextY !== null && nextY > previousY) onScrollUp();
  }, [onScrollUp]);
  const onTouchEnd = useCallback(() => { touchY.current = null; }, []);
  return { onWheel, onTouchStart, onTouchMove, onTouchEnd, onTouchCancel: onTouchEnd };
}
