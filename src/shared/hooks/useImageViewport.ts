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
  const swipe = useRef<{ x: number; y: number; horizontal: boolean } | null>(null);
  // Move the full photo with the pointer until it snaps back or changes page.
  const [offset, setOffset] = useState(0);
  const dragged = useRef(false);
  // Drives the image transform and accessible zoom percentage together.
  const [view, setView] = useState(current.current);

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
    pointers.current.set(event.pointerId, point(event));
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = measureGesture();
    swipe.current = gallery && (gallery.count > 1 || gallery.hasEarlier) && pointers.current.size === 1 && current.current.scale === 1
      ? { ...point(event), horizontal: false } : null;
    if (!swipe.current) setOffset(0);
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
        start.horizontal = true;
        const edge = dx < 0 ? gallery.index === 0 && !gallery.hasEarlier : gallery.index === gallery.count - 1;
        setOffset(edge ? dx * 0.16 : dx);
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
    setOffset(0);
    if (event.type === 'pointerup' && start?.horizontal && gallery && current.current.scale === 1) {
      const dx = point(event).x - start.x;
      const threshold = Math.min(64, event.currentTarget.clientWidth * 0.16);
      // Swiping left walks back through the conversation.
      const target = gallery.index + (dx < 0 ? -1 : 1);
      if (Math.abs(dx) >= threshold && target >= (gallery.hasEarlier ? -1 : 0) && target < gallery.count) gallery.onChange(target);
    }
    gesture.current = measureGesture();
  };

  useLayoutEffect(() => {
    swipe.current = null;
    setOffset(0);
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
    stageRef, imageRef, view, offset, reset, zoom,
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
