import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MouseEvent, PointerEvent as ReactPointerEvent } from 'react';

import type { ImageGalleryNavigation } from '@/shared/types';

/** Shared viewer gestures keep photo paging separate from pinch zoom and bounded panning. */
export function useImageViewport(source: string | number, gallery?: ImageGalleryNavigation) {
  const stageRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ x: number; y: number; distance: number } | null>(null);
  const current = useRef({ scale: 1, x: 0, y: 0 });
  // A second finger cancels paging for the entire gesture, including its one-finger tail.
  const swipe = useRef<{ x: number; y: number; horizontal: boolean; lastX: number; lastTime: number; velocity: number } | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const previousSource = useRef(source);
  const offset = useRef(0);
  const motion = useRef<Animation | null>(null);
  const dragged = useRef(false);
  // Drives the image transform and accessible zoom percentage together.
  const [view, setView] = useState(current.current);

  // Both neighbours move with the current image. Avoid a React render per pointer event.
  const moveTrack = (x: number) => {
    offset.current = x;
    if (trackRef.current) trackRef.current.style.transform = x ? 'translate3d(' + x + 'px,0,0)' : '';
  };
  const settle = (from: number) => {
    motion.current?.cancel();
    moveTrack(0);
    if (!from || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    motion.current = trackRef.current?.animate?.(
      [{ transform: 'translate3d(' + from + 'px,0,0)' }, { transform: 'translate3d(0,0,0)' }],
      { duration: 220, easing: 'cubic-bezier(.2,.7,.25,1)' },
    ) ?? null;
  };

  const update = (scale: number, x: number, y: number) => {
    const stage = stageRef.current;
    const image = imageRef.current;
    scale = Math.max(1, Math.min(8, scale));
    const maxX = stage && image ? Math.max(0, (image.offsetWidth * scale - stage.clientWidth) / 2) : 0;
    const maxY = stage && image ? Math.max(0, (image.offsetHeight * scale - stage.clientHeight) / 2) : 0;
    current.current = { scale, x: Math.max(-maxX, Math.min(maxX, x)), y: Math.max(-maxY, Math.min(maxY, y)) };
    setView(current.current);
  };
  const reset = () => update(1, 0, 0);
  const zoom = (scale: number, anchorX = 0, anchorY = 0) => {
    const before = current.current;
    const ratio = Math.max(1, Math.min(8, scale)) / before.scale;
    update(scale, anchorX - (anchorX - before.x) * ratio, anchorY - (anchorY - before.y) * ratio);
  };
  const measureGesture = () => {
    const points = [...pointers.current.values()];
    if (!points.length) return null;
    const [a, b] = points;
    return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) }
      : { ...a, distance: 0 };
  };
  const point = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 };
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (!pointers.current.size) dragged.current = false;
    const start = point(event);
    pointers.current.set(event.pointerId, start);
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = measureGesture();
    swipe.current = gallery && (gallery.count > 1 || gallery.hasEarlier) && pointers.current.size === 1 && current.current.scale === 1
      ? { ...start, horizontal: false, lastX: start.x, lastTime: event.timeStamp, velocity: 0 } : null;
    if (!swipe.current) settle(offset.current);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    const previousPoint = pointers.current.get(event.pointerId)!;
    const nextPoint = point(event);
    if (Math.hypot(nextPoint.x - previousPoint.x, nextPoint.y - previousPoint.y) > 2) dragged.current = true;
    pointers.current.set(event.pointerId, nextPoint);
    const start = swipe.current;
    if (start && gallery && current.current.scale === 1) {
      const dx = nextPoint.x - start.x;
      const dy = nextPoint.y - start.y;
      if (!start.horizontal && Math.hypot(dx, dy) < 8) return;
      dragged.current = true;
      if (start.horizontal || Math.abs(dx) > Math.abs(dy) * 1.2) {
        if (!start.horizontal) motion.current?.cancel();
        start.horizontal = true;
        const elapsed = event.timeStamp - start.lastTime;
        if (elapsed > 0) start.velocity = (nextPoint.x - start.lastX) / elapsed;
        start.lastTime = event.timeStamp;
        start.lastX = nextPoint.x;
        const edge = dx > 0 ? gallery.index === 0 : gallery.index === gallery.count - 1;
        moveTrack(edge ? dx * 0.18 : dx);
        return;
      }
      swipe.current = null;
    }
    const before = gesture.current;
    const next = measureGesture();
    if (before && next) {
      const old = current.current;
      const scale = before.distance > 0 && next.distance > 0
        ? Math.max(1, Math.min(8, old.scale * next.distance / before.distance)) : old.scale;
      const ratio = scale / old.scale;
      update(scale, next.x - (before.x - old.x) * ratio, next.y - (before.y - old.y) * ratio);
    }
    gesture.current = next;
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(event.pointerId)) return;
    const start = swipe.current;
    swipe.current = null;
    gesture.current = measureGesture();
    if (event.type === 'pointerup' && start?.horizontal && gallery && current.current.scale === 1) {
      const dx = point(event).x - start.x;
      const threshold = Math.min(80, event.currentTarget.clientWidth * 0.2);
      const flick = Math.abs(dx) >= 24 && event.timeStamp - start.lastTime < 90
        && Math.sign(dx) * start.velocity > 0.5;
      // Earlier photos sit to the left and enter from there when dragged right.
      const target = gallery.index + (dx > 0 ? -1 : 1);
      if (Math.abs(dx) >= threshold || flick) {
        if (target >= 0 && target < gallery.count) {
          gallery.onChange(target);
          return;
        }
        if (target < 0 && gallery.hasEarlier && !gallery.seeking) gallery.onChange(-1);
      }
    }
    if (offset.current) settle(offset.current);
  };

  useLayoutEffect(() => {
    swipe.current = null;
    const before = previousSource.current;
    previousSource.current = source;
    // Rebase the track by exactly one viewport, even when a page of history was prepended.
    if (typeof before === 'number' && typeof source === 'number' && before !== source) {
      settle(offset.current + Math.sign(source - before) * (stageRef.current?.clientWidth ?? 0));
    } else moveTrack(0);
    current.current = { scale: 1, x: 0, y: 0 };
    setView(current.current);
    pointers.current.clear();
    gesture.current = null;
  }, [source]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const resize = new ResizeObserver(() => {
      const { scale, x, y } = current.current;
      update(scale, x, y);
    });
    resize.observe(stage);
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      zoom(current.current.scale * Math.exp(-event.deltaY * 0.005), event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2);
    };
    stage.addEventListener('wheel', wheel, { passive: false });
    return () => { resize.disconnect(); stage.removeEventListener('wheel', wheel); };
    // Listeners read current refs so image gestures do not re-register each frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    stageRef, trackRef, imageRef, view, reset, zoom,
    stageProps: {
      onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onLostPointerCapture: onPointerUp,
      onDoubleClick: (event: MouseEvent<HTMLDivElement>) => {
        if (dragged.current) return;
        const rect = event.currentTarget.getBoundingClientRect();
        zoom(current.current.scale > 1 ? 1 : 2.5, event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2);
      },
    },
    wasDragged: () => dragged.current,
  };
}
