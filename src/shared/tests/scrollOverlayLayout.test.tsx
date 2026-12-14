import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ScrollOverlayLayout } from '@/shared/ui';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('updates bottom reserve for changing footer height while keeping scroll content and controls mounted', () => {
  let height = 80;
  let notify!: ResizeObserverCallback;
  const disconnect = vi.fn();
  const observe = vi.fn();
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { notify = callback; }
    observe = observe;
    disconnect = disconnect;
  });
  const original = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-scroll-overlay-footer') ? { height } as DOMRect : original.call(this);
  });
  const content = <div data-testid="reading-region">Reading content</div>;
  const { container, rerender, unmount } = render(<ScrollOverlayLayout>{content}<button>Send</button></ScrollOverlayLayout>);
  const frame = container.firstElementChild as HTMLElement;
  const readingRegion = screen.getByTestId('reading-region');
  const button = screen.getByRole('button');
  Object.defineProperty(readingRegion, 'scrollTop', { value: 320, writable: true });
  expect(frame.style.getPropertyValue('--scroll-overlay-height')).toBe('80px');
  height = 140;
  act(() => notify([], {} as ResizeObserver));
  expect(frame.style.getPropertyValue('--scroll-overlay-height')).toBe('140px');
  rerender(<ScrollOverlayLayout>{content}<button>Stop</button></ScrollOverlayLayout>);
  expect(screen.getByRole('button')).toBe(button);
  expect(screen.getByTestId('reading-region')).toBe(readingRegion);
  expect(readingRegion.scrollTop).toBe(320);
  expect(observe).toHaveBeenCalledOnce();
  unmount();
  expect(disconnect).toHaveBeenCalledOnce();
});

it('measures a changing workspace header without resetting its inset in a nested composer', () => {
  let height = 64;
  const callbacks: ResizeObserverCallback[] = [];
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { callbacks.push(callback); }
    observe() {} disconnect() {}
  });
  const original = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-scroll-overlay-header') ? { height } as DOMRect : original.call(this);
  });
  const { container, rerender } = render(<ScrollOverlayLayout header={<header>Title</header>}>
    <ScrollOverlayLayout><div data-testid="reading-region" /><button>Send</button></ScrollOverlayLayout>
  </ScrollOverlayLayout>);
  const frame = container.firstElementChild as HTMLElement;
  const readingRegion = screen.getByTestId('reading-region');
  const nested = readingRegion.closest('.scroll-overlay-layout') as HTMLElement;
  expect(frame.style.getPropertyValue('--scroll-overlay-top-height')).toBe('64px');
  expect(nested.style.getPropertyValue('--scroll-overlay-top-height')).toBe('');
  height = 96;
  act(() => { for (const callback of callbacks) callback([], {} as ResizeObserver); });
  expect(frame.style.getPropertyValue('--scroll-overlay-top-height')).toBe('96px');
  rerender(<ScrollOverlayLayout header={<header>Files</header>} overlayHeader={false}>
    <ScrollOverlayLayout><div data-testid="reading-region" /><button>Send</button></ScrollOverlayLayout>
  </ScrollOverlayLayout>);
  expect(frame.getAttribute('data-overlay-header')).toBe('false');
  expect(screen.getByTestId('reading-region')).toBe(readingRegion);
});
