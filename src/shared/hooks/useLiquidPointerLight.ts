import { useEffect } from 'react';
import type { RefObject } from 'react';

/** Shared glass surfaces and native buttons track local pointer coordinates without rerendering their content. */
export function useLiquidPointerLight(
  lightRef: RefObject<HTMLElement | null>,
  anchorRef: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    const light = lightRef.current;
    const host = anchorRef.current?.parentElement;
    if (!light || !host) return;
    const move = (event: PointerEvent) => {
      const bounds = host.getBoundingClientRect();
      light.style.setProperty('--liquid-pointer-x', `${event.clientX - bounds.left}px`);
      light.style.setProperty('--liquid-pointer-y', `${event.clientY - bounds.top}px`);
    };
    const reset = () => {
      light.style.removeProperty('--liquid-pointer-x');
      light.style.removeProperty('--liquid-pointer-y');
    };
    // These listeners only paint decoration; native gestures, clicks and focus remain with the host.
    host.addEventListener('pointermove', move, { passive: true });
    host.addEventListener('pointerleave', reset);
    return () => {
      host.removeEventListener('pointermove', move);
      host.removeEventListener('pointerleave', reset);
      reset();
    };
  }, [lightRef, anchorRef]);
}
