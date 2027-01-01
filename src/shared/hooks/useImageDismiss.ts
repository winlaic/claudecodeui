import { useCallback, useLayoutEffect, useRef } from 'react';

type Pull = {
  root: HTMLElement;
  track: HTMLElement;
  height: number;
  reduced: boolean;
  animation?: Animation;
  closing?: boolean;
};

/** ImageLightbox keeps dismissal motion separate from the photo's own zoom and pan. */
export function useImageDismiss(onDismiss?: () => void) {
  // Only the active gesture owns these styles. Pointer moves never render the chat.
  const active = useRef<Pull | null>(null);
  const reset = useCallback(() => {
    const pull = active.current;
    if (!pull) return;
    active.current = null;
    pull.animation?.cancel();
    delete pull.root.dataset.photoPull;
    pull.root.style.removeProperty('--photo-shade');
    pull.root.style.removeProperty('--photo-controls');
    pull.track.style.removeProperty('transform');
    pull.track.style.removeProperty('opacity');
  }, []);
  useLayoutEffect(() => reset, [reset]);

  function move(track: HTMLElement, start: { x: number; y: number }, dx: number, dy: number) {
    if (!active.current) {
      const root = track.closest<HTMLElement>('.image-lightbox');
      if (!root) return;
      active.current = {
        track, root, height: Math.max(1, track.clientHeight),
        reduced: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
      };
      root.dataset.photoPull = 'drag';
    }
    const { root, height, reduced } = active.current;
    const distance = Math.abs(dy) / height;
    const progress = Math.min(1, distance / 0.48);
    // Keep the touched point under the finger as the photo shrinks. Ease off
    // the shrink rate as the drag approaches the edge of the screen.
    const scale = reduced ? 1 : 1 - 0.54 * (1 - Math.exp(-distance / 0.45));
    const x = reduced ? 0 : dx + start.x * (1 - scale);
    const y = reduced ? 0 : dy + start.y * (1 - scale);
    track.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
    // Keep text in the photo legible against the chat until the final stretch.
    track.style.opacity = String(1 - 0.15 * progress ** 4);
    root.style.setProperty('--photo-shade', String((1 - progress) ** 1.35));
    root.style.setProperty('--photo-controls', String(Math.max(0, 1 - progress * 2.6) ** 2));
  }

  function release(dy: number, velocity: number, cancelled: boolean) {
    const pull = active.current;
    if (!pull) return;
    const { root, track, height } = pull;
    const distance = Math.abs(dy);
    const threshold = Math.min(150, Math.max(76, height * 0.16));
    const flick = distance >= 28 && Math.sign(dy) * velocity > 0.65;
    const close = !cancelled && (distance >= threshold || flick);
    if (pull.reduced || !track.animate) {
      reset();
      if (close) onDismiss?.();
      return;
    }
    pull.closing = close;
    root.dataset.photoPull = close ? 'exit' : 'return';
    root.style.setProperty('--photo-shade', close ? '0' : '1');
    root.style.setProperty('--photo-controls', close ? '0' : '1');
    const travel = Math.sign(dy) * (height * 0.1 + Math.min(80, Math.abs(velocity) * 55));
    const end = close ? `translateY(${travel}px) ${track.style.transform} scale(.76)` : 'none';
    pull.animation = track.animate([
      { transform: track.style.transform, opacity: track.style.opacity },
      { transform: end, opacity: close ? 0 : 1 },
    ], { duration: close ? 190 : 280, easing: close ? 'cubic-bezier(.2,.6,.35,1)' : 'cubic-bezier(.2,.9,.25,1.06)', fill: 'forwards' });
    pull.animation.onfinish = () => {
      if (active.current !== pull) return;
      // Keep the last transparent frame until React actually unmounts the viewer.
      if (close) onDismiss?.();
      else reset();
    };
  }

  return { active, move, release, reset };
}
