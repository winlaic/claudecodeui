import { useLayoutEffect, useRef } from 'react';

/** Toasts and the durable center animate stable card wrappers; the glass card keeps its independent entrance and exit. */
export function useNotificationStackMotion() {
  const containerRef = useRef<HTMLDivElement>(null);
  // Store layout positions, independently of scrolling and any animation still in flight.
  const positions = useRef(new Map<string, number>());
  // Retarget only this hook's animations, without disturbing the card's CSS animation.
  const animations = useRef(new Map<HTMLElement, Animation>());

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) {
      positions.current.clear();
      animations.current.forEach(animation => animation.cancel());
      animations.current.clear();
      return;
    }
    const next = new Map<string, number>();
    const origin = container.getBoundingClientRect().top - container.scrollTop;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    for (const node of container.querySelectorAll<HTMLElement>(':scope > [data-notification-id]')) {
      const id = node.dataset.notificationId!;
      const transform = getComputedStyle(node).transform;
      const translation = !transform || transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42;
      const top = node.getBoundingClientRect().top - origin - translation;
      const previous = positions.current.get(id);
      const delta = previous === undefined ? -8 : previous + translation - top;
      next.set(id, top);
      if (!reduced && previous !== undefined && Math.abs(previous - top) < 0.5) continue;
      animations.current.get(node)?.cancel();
      animations.current.delete(node);
      if (reduced || typeof node.animate !== 'function' || !positions.current.size || (previous !== undefined && Math.abs(delta) < 0.5)) continue;
      const animation = node.animate([
        { transform: `translateY(${delta}px)`, opacity: previous === undefined ? 0 : 1 },
        { transform: 'translateY(0)', opacity: 1 },
      ], { duration: 300, easing: 'cubic-bezier(.2,.8,.2,1)' });
      animations.current.set(node, animation);
    }
    for (const [node, animation] of animations.current) {
      if (!container.contains(node)) { animation.cancel(); animations.current.delete(node); }
    }
    positions.current = next;
  });

  useLayoutEffect(() => {
    const active = animations.current;
    return () => { active.forEach(animation => animation.cancel()); active.clear(); positions.current.clear(); };
  }, []);
  return containerRef;
}
