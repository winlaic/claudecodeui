import { createContext, useEffect, useMemo } from 'react';
import type { ReactNode } from 'react';

type Source = { element: HTMLElement; rect: DOMRect; radius: string; snapshot?: HTMLElement; expires?: ReturnType<typeof setTimeout> };

function visible(element: HTMLElement, rect: DOMRect): boolean {
  if (!element.isConnected || !rect.width || !rect.height || rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth) return false;
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (!/(auto|scroll|hidden|clip)/.test(`${style.overflowX} ${style.overflowY}`)) continue;
    const clip = parent.getBoundingClientRect();
    if (rect.bottom <= clip.top || rect.top >= clip.bottom || rect.right <= clip.left || rect.left >= clip.right) return false;
  }
  return true;
}

function canAnimate(): boolean {
  return typeof HTMLElement.prototype.animate === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches && document.visibilityState !== 'hidden';
}

function snapshot(element: HTMLElement): HTMLElement {
  const clone = element.cloneNode(true) as HTMLElement;
  clone.removeAttribute('id');
  clone.querySelectorAll('[id]').forEach(child => child.removeAttribute('id'));
  clone.inert = true;
  clone.setAttribute('aria-hidden', 'true');
  return clone;
}

function bubbleFrames(origin: DOMRect, destination: DOMRect, scale: number): Keyframe[] {
  const x = destination.left - origin.left;
  const y = destination.top - origin.top;
  // A brief lift has its own timing. Transform interpolates continuously between
  // the endpoints, so neither the travel nor the enlargement pauses at the crest.
  const lift = Math.min(6, Math.abs(y) * 0.12);
  return [
    { transform: 'translate3d(0,0,0) scale(1)', translate: '0px 0px', easing: 'cubic-bezier(0.3, 0, 0.22, 1)' },
    { translate: `0px -${lift}px`, offset: 0.18, easing: 'cubic-bezier(0.35, 0, 0.4, 1)' },
    { transform: `translate3d(${x}px,${y}px,0) scale(${scale})`, translate: '0px 0px' },
  ];
}

function createMotion(scope: string | null) {
  // Sources live only in this chat view; short-lived snapshots bridge native queue removal and its user receipt.
  const sources = new Map<string, Source>();
  const flights = new Map<string, { bind(element: HTMLElement): void; cancel(): void }>();
  const match = <T,>(entries: Map<string, T>, id: string) => {
    const nativeId = id.startsWith('local_') ? id.slice(6) : id;
    if (entries.has(nativeId)) return nativeId;
    return [...entries.keys()].find(key => nativeId === key || nativeId.startsWith(`${key}_`));
  };
  return {
    source(id: string, element: HTMLElement) {
      if (!canAnimate()) return () => {};
      const previous = sources.get(id);
      if (previous?.expires) clearTimeout(previous.expires);
      const source: Source = { element, rect: element.getBoundingClientRect(), radius: getComputedStyle(element).borderRadius };
      sources.set(id, source);
      return () => {
        if (sources.get(id) !== source) return;
        const rect = element.getBoundingClientRect();
        if (visible(element, rect)) { source.rect = rect; source.radius = getComputedStyle(element).borderRadius; source.snapshot = snapshot(element); }
        // shortcut: Receipts delayed beyond 1.5 s appear directly; extend this only if native handoffs need it.
        source.expires = setTimeout(() => { if (sources.get(id) === source) sources.delete(id); }, 1500);
      };
    },
    target(id: string, element: HTMLElement) {
      if (!canAnimate()) return;
      const flying = match(flights, id);
      if (flying) { flights.get(flying)!.bind(element); return; }
      const key = match(sources, id);
      if (!key) return;
      const source = sources.get(key)!;
      sources.delete(key);
      if (source.expires) clearTimeout(source.expires);
      const origin = source.element.isConnected ? source.element.getBoundingClientRect() : source.rect;
      if ((!source.snapshot && !visible(source.element, origin)) || !origin.width || !origin.height) return;
      let target = element;
      let opacity = target.style.opacity;
      const sourceOpacity = source.element.style.opacity;
      // Keep the original bubble visible while the transcript and its scroll position settle.
      const overlay = document.createElement('div');
      overlay.dataset.queuedMessageFlight = scope ?? 'new';
      overlay.setAttribute('aria-hidden', 'true');
      overlay.inert = true;
      Object.assign(overlay.style, { position: 'fixed', zIndex: '60', pointerEvents: 'none', overflow: 'hidden',
        left: `${origin.left}px`, top: `${origin.top}px`, width: `${origin.width}px`, height: `${origin.height}px`,
        borderRadius: source.radius, fontFamily: getComputedStyle(target).fontFamily, boxSizing: 'border-box' });
      const outgoing = source.snapshot ?? snapshot(source.element);
      const sameBubble = outgoing.matches('.transcript-user-bubble') && target.matches('.transcript-user-bubble')
        && outgoing.textContent === target.textContent;
      if (sameBubble) Object.assign(overlay.style, { transformOrigin: 'top left', overflow: 'visible' });
      Object.assign(outgoing.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', margin: '0', opacity: '1' });
      overlay.append(outgoing);
      document.body.append(overlay);
      if (source.element.isConnected) source.element.style.opacity = '0';
      target.style.opacity = '0';
      let frame = 0;
      let animation: Animation | undefined;
      let ended = false;
      const cancel = () => {
        if (ended) return;
        ended = true;
        cancelAnimationFrame(frame);
        target.style.opacity = opacity;
        source.element.style.opacity = sourceOpacity;
        overlay.remove();
        animation?.cancel();
        flights.delete(key);
        for (const event of ['wheel', 'touchmove', 'pointerdown', 'keydown', 'resize']) window.removeEventListener(event, cancel, true);
      };
      const bind = (next: HTMLElement) => {
        if (next === target) return;
        target.style.opacity = opacity;
        target = next; opacity = next.style.opacity; next.style.opacity = '0';
      };
      flights.set(key, { bind, cancel });
      for (const event of ['wheel', 'touchmove', 'pointerdown', 'keydown', 'resize']) window.addEventListener(event, cancel, { capture: true, passive: true });
      // Let the transcript's existing scroll controller settle before measuring the destination.
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => {
        if (ended) return;
        let destination = target.getBoundingClientRect();
        if (!visible(target, destination) || !canAnimate()) { cancel(); return; }
        const style = getComputedStyle(target);
        // The queue uses the transcript's layout at a smaller scale. Only a clipped
        // or differently wrapped bubble needs a second layout during the handoff.
        const scale = destination.width / origin.width;
        const sameLayout = sameBubble && Math.abs(origin.height * scale - destination.height) < 1;
        const frames = () => sameBubble
          ? bubbleFrames(origin, destination, scale)
          : [{ left: `${origin.left}px`, top: `${origin.top}px`, width: `${origin.width}px`, height: `${origin.height}px`, borderRadius: source.radius },
          { left: `${destination.left}px`, top: `${destination.top}px`, width: `${destination.width}px`, height: `${destination.height}px`, borderRadius: style.borderRadius }];
        try {
          animation = overlay.animate(frames(), { duration: sameBubble ? 320 : 300, easing: sameBubble ? 'linear' : 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' });
          // Lay out the moving text once at its final size and color. This avoids
          // switching from a zoomed preview to native text at the last frame.
          const incoming = sameLayout ? outgoing : snapshot(target);
          incoming.removeAttribute('data-queued');
          Object.assign(incoming.style, { position: 'absolute', right: '0', top: '0', width: `${destination.width}px`, height: `${destination.height}px`, margin: '0', maxWidth: 'none', opacity: '1', boxSizing: 'border-box' });
          if (sameBubble) Object.assign(incoming.style, { left: '0', transformOrigin: 'top left', transform: `scale(${1 / scale})` });
          if (!sameLayout) {
            overlay.append(incoming);
            const fade = { duration: sameBubble ? 110 : 240, delay: sameBubble ? 50 : 0, fill: 'both' } as const;
            outgoing.animate([{ opacity: 1 }, { opacity: 0 }], fade);
            incoming.animate([{ opacity: 0 }, { opacity: 1 }], fade);
          }
          void animation.finished.then(cancel, cancel);
          const follow = () => {
            if (ended) return;
            const next = target.getBoundingClientRect();
            if (!visible(target, next)) { cancel(); return; }
            if (Math.abs(next.top - destination.top) > 0.5 || Math.abs(next.left - destination.left) > 0.5) {
              destination = next; (animation!.effect as KeyframeEffect).setKeyframes(frames());
            }
            frame = requestAnimationFrame(follow);
          };
          frame = requestAnimationFrame(follow);
        } catch { cancel(); }
      }); });
    },
    dispose() {
      for (const source of sources.values()) if (source.expires) clearTimeout(source.expires);
      sources.clear();
      for (const flight of [...flights.values()]) flight.cancel();
    },
  };
}

/** Queue cards and transcript bubbles share only visual handoff state, never submission or history state. */
export const QueuedMessageMotionContext = createContext<ReturnType<typeof createMotion> | null>(null);

/** ChatInterface scopes motion to the viewed session without remounting its composer or scroll container. */
export function QueuedMessageMotionProvider({ scope, children }: { scope: string | null; children: ReactNode }) {
  const motion = useMemo(() => createMotion(scope), [scope]);
  useEffect(() => () => motion.dispose(), [motion]);
  return <QueuedMessageMotionContext.Provider value={motion}>{children}</QueuedMessageMotionContext.Provider>;
}
