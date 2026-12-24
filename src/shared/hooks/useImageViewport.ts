import { useEffect, useRef, useState } from 'react';
import type { MouseEvent, PointerEvent as ReactPointerEvent } from 'react';

/** Used by the shared image viewer for image-only pinch zoom and bounded panning. */
export function useImageViewport(source: string) {
  const stageRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ x: number; y: number; distance: number } | null>(null);
  const current = useRef({ scale: 1, x: 0, y: 0 });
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
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    const previousPoint = pointers.current.get(event.pointerId)!;
    const nextPoint = point(event);
    if (Math.hypot(nextPoint.x - previousPoint.x, nextPoint.y - previousPoint.y) > 2) dragged.current = true;
    pointers.current.set(event.pointerId, nextPoint);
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
    pointers.current.delete(event.pointerId);
    gesture.current = measureGesture();
  };

  useEffect(() => {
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
    stageRef, imageRef, view, reset, zoom,
    stageProps: {
      onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onLostPointerCapture: onPointerUp,
      onDoubleClick: (event: MouseEvent<HTMLDivElement>) => {
        const rect = event.currentTarget.getBoundingClientRect();
        zoom(current.current.scale > 1 ? 1 : 2.5, event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2);
      },
    },
    wasDragged: () => dragged.current,
  };
}
