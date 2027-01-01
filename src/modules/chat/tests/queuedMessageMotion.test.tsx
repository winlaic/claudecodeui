import { StrictMode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { QueuedMessageMotionProvider } from '@/modules/chat/context/QueuedMessageMotionContext';
import { useQueuedMessageSource, useQueuedMessageTarget } from '@/modules/chat/hooks/useQueuedMessageMotion';

function Source() { return <div data-role="source" style={{ borderRadius: '18px' }} ref={useQueuedMessageSource('input')}>same prompt</div>; }
function Target({ id }: { id: string }) { return <div data-role="target" ref={useQueuedMessageTarget(id)}>same prompt</div>; }
function View({ source = true, target, scope = 'A' }: { source?: boolean; target?: string; scope?: string }) {
  return <QueuedMessageMotionProvider scope={scope}>{source && <Source />}{target && <Target key={target} id={target} />}</QueuedMessageMotionProvider>;
}

let finishes: Array<() => void>;
let animations: Array<{ element: HTMLElement; frames: Keyframe[] }>;
beforeEach(() => {
  finishes = []; animations = [];
  vi.useFakeTimers();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 16));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => window.clearTimeout(id));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute('data-queued')) return DOMRect.fromRect({ x: 80, y: 650, width: 110, height: this.dataset.queued === 'clipped' ? 25 : 35 });
    if (this.matches('.transcript-user-bubble')) return DOMRect.fromRect({ x: 280, y: 120, width: 154, height: 49 });
    return DOMRect.fromRect(this.dataset.role === 'source' ? { x: 20, y: 650, width: 420, height: 80 } : { x: 280, y: 120, width: 160, height: 50 });
  });
  vi.stubGlobal('Animation', class {});
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: vi.fn(function (this: HTMLElement, frames: Keyframe[]) {
    animations.push({ element: this, frames });
    return { finished: new Promise<void>(resolve => finishes.push(resolve)), cancel: vi.fn(), effect: { setKeyframes: vi.fn() } };
  }) });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); delete (HTMLElement.prototype as Partial<HTMLElement>).animate; });

test.each(['compact', 'clipped'])('a %s bubble lifts and scales into the transcript without reflow or overshoot', async layout => {
  function Bubble({ pending }: { pending: boolean }) {
    const source = useQueuedMessageSource(pending ? 'input' : undefined);
    const target = useQueuedMessageTarget(pending ? undefined : 'input');
    return <div ref={pending ? source : target} className="transcript-user-bubble" data-queued={pending ? layout : undefined}>my prompt</div>;
  }
  const view = render(<QueuedMessageMotionProvider scope="A"><Bubble key="pending" pending /></QueuedMessageMotionProvider>);
  view.rerender(<QueuedMessageMotionProvider scope="A"><Bubble key="sent" pending={false} /></QueuedMessageMotionProvider>);
  const overlay = document.querySelector('[data-queued-message-flight]')!;
  expect(overlay.textContent).toBe('my prompt');
  expect(overlay.getAttribute('aria-hidden')).toBe('true');
  expect(overlay.firstElementChild!.getAttribute('data-queued')).toBe(layout);
  act(() => vi.advanceTimersByTime(32));
  const clipped = layout === 'clipped';
  expect(animations).toHaveLength(clipped ? 3 : 1);
  const flight = animations[0].frames;
  expect(flight).toMatchObject([
    { transform: 'translate3d(0,0,0) scale(1)', translate: '0px 0px' },
    { offset: 0.18, translate: '0px -6px' },
    { transform: 'translate3d(200px,-530px,0) scale(1.4)', translate: '0px 0px' },
  ]);
  expect(flight[1]).not.toHaveProperty('transform');
  for (const frame of flight) {
    expect(Object.keys(frame).every(key => ['transform', 'translate', 'offset', 'easing'].includes(key))).toBe(true);
  }
  expect(overlay.childElementCount).toBe(clipped ? 2 : 1);
  const incoming = overlay.lastElementChild as HTMLElement;
  expect(incoming.hasAttribute('data-queued')).toBe(false);
  expect(incoming.style.width).toBe('154px');
  expect(incoming.style.height).toBe('49px');
  expect(Number(incoming.style.transform.match(/scale\(([^)]+)\)/)?.[1])).toBeCloseTo(10 / 14);
  if (clipped) {
    expect(overlay.firstElementChild!.getAttribute('data-queued')).toBe('clipped');
    expect(animations[1].frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    expect(animations[2].frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  }
  await act(async () => finishes[0]());
  expect(view.container.querySelector<HTMLElement>('.transcript-user-bubble')!.style.opacity).toBe('');
});

test('a consumed card morphs into its paired bubble without moving transcript layout', async () => {
  const view = render(<View />);
  view.rerender(<View source={false} target="local_input" />);
  const bubble = view.container.querySelector<HTMLElement>('[data-role="target"]')!;
  expect(bubble.style.opacity).toBe('0');
  act(() => vi.advanceTimersByTime(32));
  expect(document.querySelectorAll('[data-queued-message-flight]')).toHaveLength(1);
  expect(animations).toHaveLength(3);
  expect(animations[0].frames[0]).toMatchObject({ left: '20px', top: '650px', borderRadius: '18px' });
  expect(animations[0].frames[1]).toMatchObject({ left: '280px', top: '120px' });
  expect(bubble.style.transform).toBe('');
  await act(async () => finishes[0]());
  expect(bubble.style.opacity).toBe('');
  expect(document.querySelector('[data-queued-message-flight]')).toBeNull();
});

test('native user receipts replace the optimistic bubble during one animation without replaying it', async () => {
  const view = render(<View />);
  view.rerender(<View source={false} target="local_input" />);
  act(() => vi.advanceTimersByTime(32));
  view.rerender(<View source={false} target="input_text_0" />);
  expect(animations).toHaveLength(3);
  const bubble = view.container.querySelector<HTMLElement>('[data-role="target"]')!;
  expect(bubble.style.opacity).toBe('0');
  await act(async () => finishes[0]());
  expect(bubble.style.opacity).toBe('');
});

test('same text with another identity, a discarded card, and session navigation never create a flight', () => {
  const view = render(<View />);
  view.rerender(<View target="other-input" />);
  act(() => vi.advanceTimersByTime(32));
  expect(animations).toEqual([]);
  view.rerender(<View source={false} />);
  act(() => vi.advanceTimersByTime(1600));
  view.rerender(<View source={false} target="input" scope="B" />);
  act(() => vi.advanceTimersByTime(32));
  expect(animations).toEqual([]);
});

test('reduced motion displays the bubble immediately, without a hidden intermediate state', () => {
  vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList);
  const view = render(<View />);
  view.rerender(<View source={false} target="input" />);
  act(() => vi.advanceTimersByTime(32));
  expect(animations).toEqual([]);
  expect(view.container.querySelector<HTMLElement>('[data-role="target"]')!.style.opacity).toBe('');
});

test('scroll gestures cancel the visual flight immediately and reveal the real message', () => {
  const view = render(<View />);
  view.rerender(<View source={false} target="input" />);
  act(() => vi.advanceTimersByTime(32));
  window.dispatchEvent(new Event('wheel'));
  expect(document.querySelector('[data-queued-message-flight]')).toBeNull();
  expect(view.container.querySelector<HTMLElement>('[data-role="target"]')!.style.opacity).toBe('');
});

test('Strict Mode effect replay preserves registration and navigation cleans up a running flight', () => {
  const view = render(<StrictMode><View /></StrictMode>);
  view.rerender(<StrictMode><View source={false} target="input" /></StrictMode>);
  act(() => vi.advanceTimersByTime(32));
  expect(document.querySelector('[data-queued-message-flight]')).not.toBeNull();
  view.rerender(<StrictMode><View source={false} target="input" scope="B" /></StrictMode>);
  expect(document.querySelector('[data-queued-message-flight]')).toBeNull();
});
