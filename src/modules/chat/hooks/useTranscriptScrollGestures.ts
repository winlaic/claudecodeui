import { useCallback, useRef } from 'react';
import type { TouchEventHandler, WheelEventHandler } from 'react';

import type { TranscriptTouchInput } from '@/shared/types';

/** ChatMessagesPane recognizes explicit upward input even when a short transcript cannot emit a native scroll event. */
export function useTranscriptScrollGestures(onScrollUp: () => void, onTouchInput?: (input: TranscriptTouchInput) => void) {
  // Finger movement toward the bottom of the screen requests older content; retain its previous position to identify direction.
  const touchY = useRef<number | null>(null);
  const onWheel = useCallback<WheelEventHandler<HTMLDivElement>>((event) => {
    if (event.deltaY < 0) onScrollUp();
  }, [onScrollUp]);
  const onTouchStart = useCallback<TouchEventHandler<HTMLDivElement>>((event) => {
    touchY.current = event.touches.length === 1 ? event.touches[0].clientY : null;
    onTouchInput?.(event.touches.length === 1
      ? { phase: 'start', x: event.touches[0].clientX, y: event.touches[0].clientY } : { phase: 'end' });
  }, [onTouchInput]);
  const onTouchMove = useCallback<TouchEventHandler<HTMLDivElement>>((event) => {
    const previousY = touchY.current;
    const nextY = event.touches.length === 1 ? event.touches[0].clientY : null;
    touchY.current = nextY;
    onTouchInput?.(event.touches.length === 1
      ? { phase: 'move', x: event.touches[0].clientX, y: event.touches[0].clientY } : { phase: 'end' });
    if (previousY !== null && nextY !== null && nextY > previousY) onScrollUp();
  }, [onScrollUp, onTouchInput]);
  const onTouchEnd = useCallback(() => { touchY.current = null; onTouchInput?.({ phase: 'end' }); }, [onTouchInput]);
  return { onWheel, onTouchStart, onTouchMove, onTouchEnd, onTouchCancel: onTouchEnd };
}
