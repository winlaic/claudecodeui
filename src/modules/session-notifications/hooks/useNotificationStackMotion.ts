import { useLayoutEffect, useRef } from 'react';

import type { SessionNotificationRecord } from '@/shared/types';

/** NotificationTray animates layout wrappers separately from each card's entrance and swipe gesture. */
export function useNotificationStackMotion(open: boolean, items: readonly SessionNotificationRecord[]) {
  const listRef = useRef<HTMLDivElement>(null);
  // Layout coordinates exclude scrolling; an interrupted transition continues from its current visual position.
  const positions = useRef(new Map<string, number>());
  const animations = useRef(new Map<HTMLElement, Animation>());
  const width = useRef(0);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!open || !list) {
      positions.current.clear();
      animations.current.forEach(animation => animation.cancel());
      animations.current.clear();
      return;
    }
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const resized = width.current !== list.clientWidth;
    width.current = list.clientWidth;
    const next = new Map<string, number>();
    const moves = [...list.children].map(child => {
      const node = child as HTMLElement;
      const id = node.dataset.notificationSlot!;
      const top = node.offsetTop;
      const previous = positions.current.get(id);
      const running = animations.current.get(node);
      const translation = running ? Number.parseFloat(getComputedStyle(node).translate.split(/\s+/)[1]) || 0 : 0;
      next.set(id, top);
      return { node, top, previous, translation };
    });
    for (const { node, top, previous, translation } of moves) {
      if (!reduced && !resized && previous === top) continue;
      animations.current.get(node)?.cancel();
      animations.current.delete(node);
      if (reduced || resized || previous === undefined || !node.animate) continue;
      const delta = previous + translation - top;
      if (Math.abs(delta) < .5) continue;
      const animation = node.animate([{ translate: `0 ${delta}px` }, { translate: '0 0' }], {
        duration: 380, easing: 'cubic-bezier(.22,1,.36,1)',
      });
      animations.current.set(node, animation);
    }
    for (const [node, animation] of animations.current) {
      if (!list.contains(node) || animation.playState === 'finished') { animation.cancel(); animations.current.delete(node); }
    }
    positions.current = next;
  }, [open, items]);
  useLayoutEffect(() => {
    const active = animations.current;
    return () => { active.forEach(animation => animation.cancel()); active.clear(); positions.current.clear(); };
  }, []);
  return listRef;
}
