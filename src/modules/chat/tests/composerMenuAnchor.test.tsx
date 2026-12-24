import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ComposerMenuSurface } from '@/modules/chat/composer/ComposerMenuPrimitives';
import { useComposerMenuAnchor } from '@/modules/chat/hooks/useComposerMenuAnchor';

const originalWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth')!;
const originalViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport');
// Deliver size notifications explicitly after changing the fixture's intrinsic width.
const resizeCallbacks: ResizeObserverCallback[] = [];
let triggerLeft = 40;
let intrinsicWidth = 240;
let intrinsicHeight = 160;
let renderCount = 0;
function closeMenu() {}

function Menu() {
  renderCount++;
  const { triggerRef, menuRef, anchor } = useComposerMenuAnchor(true, closeMenu);
  return <>
    <button ref={node => {
      triggerRef.current = node;
      if (node) node.getBoundingClientRect = () => new DOMRect(triggerLeft, 440, 32, 32);
    }}>Model</button>
    {anchor && <ComposerMenuSurface anchor={anchor} ariaLabel="Models" menuRef={node => {
      menuRef.current = node;
      if (node) node.getBoundingClientRect = () => {
        // Intrinsic sizing is independent of the right offset, as with the real w-max surface.
        const width = Math.min(intrinsicWidth, Number.parseFloat(node.style.maxWidth));
        const height = Math.min(intrinsicHeight, Number.parseFloat(node.style.maxHeight));
        return new DOMRect(window.innerWidth - Number.parseFloat(node.style.right) - width,
          window.innerHeight - Number.parseFloat(node.style.bottom) - height, width, height);
      };
    }}>Menu content</ComposerMenuSurface>}
  </>;
}

beforeEach(() => {
  triggerLeft = 40; intrinsicWidth = 240; intrinsicHeight = 160; renderCount = 0; resizeCallbacks.length = 0;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 360 });
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: undefined });
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { resizeCallbacks.push(callback); }
    observe() {} disconnect() {}
  });
});

afterEach(() => {
  Object.defineProperty(window, 'innerWidth', originalWidth);
  if (originalViewport) Object.defineProperty(window, 'visualViewport', originalViewport);
  else Reflect.deleteProperty(window, 'visualViewport');
  vi.unstubAllGlobals();
});

it('keeps a menu near a left-edge trigger inside the viewport before paint', () => {
  render(<Menu />);
  const bounds = screen.getByRole('menu').getBoundingClientRect();
  expect(bounds.left).toBe(8);
  expect(bounds.right).toBeLessThanOrEqual(352);
  expect(renderCount).toBeLessThanOrEqual(6);
});

it('retains trigger alignment when the real menu width fits', () => {
  triggerLeft = 286;
  render(<Menu />);
  expect(screen.getByRole('menu').getBoundingClientRect().right).toBe(318);
});

it('lets a narrow viewport constrain the menu below the old 200px floor', () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 180 });
  render(<Menu />);
  const bounds = screen.getByRole('menu').getBoundingClientRect();
  expect(bounds.left).toBe(8);
  expect(bounds.right).toBe(172);
  expect(bounds.width).toBe(164);
});

it('follows the visual viewport when it scrolls or resizes independently of the window', () => {
  const viewport = Object.assign(new EventTarget(), { offsetLeft: 40, width: 260 });
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
  render(<Menu />);
  expect(screen.getByRole('menu').getBoundingClientRect().left).toBe(48);
  act(() => { viewport.offsetLeft = 70; viewport.dispatchEvent(new Event('scroll')); });
  expect(screen.getByRole('menu').getBoundingClientRect().left).toBe(78);
  act(() => { viewport.width = 220; viewport.dispatchEvent(new Event('resize')); });
  const bounds = screen.getByRole('menu').getBoundingClientRect();
  expect(bounds.left).toBe(78);
  expect(bounds.right).toBeLessThanOrEqual(282);
});

it('repositions growing content without a render feedback loop on repeated measurements', () => {
  render(<Menu />);
  expect(resizeCallbacks).toHaveLength(1);
  act(() => { intrinsicWidth = 300; resizeCallbacks[0]([], {} as ResizeObserver); });
  const bounds = screen.getByRole('menu').getBoundingClientRect();
  expect(bounds.left).toBe(8); expect(bounds.width).toBe(300);
  const settledRenders = renderCount;
  act(() => { for (let index = 0; index < 5; index++) resizeCallbacks[0]([], {} as ResizeObserver); });
  expect(renderCount).toBeLessThanOrEqual(settledRenders + 2);
  expect(screen.getByRole('menu').getBoundingClientRect().left).toBe(8);
});

it('keeps a tall menu in a reduced visual viewport while the keyboard moves its bounds', () => {
  intrinsicHeight = 500;
  const viewport = Object.assign(new EventTarget(), { offsetLeft: 0, width: 360, offsetTop: 80, height: 400 });
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
  render(<Menu />);
  expect(screen.getByRole('menu').getBoundingClientRect().top).toBe(88);
  expect(screen.getByRole('menu').getBoundingClientRect().bottom).toBe(432);
  act(() => { viewport.offsetTop = 0; viewport.height = 120; viewport.dispatchEvent(new Event('resize')); });
  const bounds = screen.getByRole('menu').getBoundingClientRect();
  expect(bounds.top).toBe(8); expect(bounds.bottom).toBe(112);
});

it('attaches sizing observers after a later sibling supplies its imperative trigger ref', () => {
  let trigger: HTMLButtonElement | null = null;
  let nextFrame!: FrameRequestCallback;
  const observed: Element[] = [];
  const getTrigger = () => trigger;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { nextFrame = callback; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('ResizeObserver', class { observe(element: Element) { observed.push(element); } disconnect() {} });
  function DelayedMenu() {
    const { menuRef, anchor } = useComposerMenuAnchor(true, closeMenu, 320, { getTrigger });
    return <div ref={menuRef} data-bottom={anchor?.bottom}>Commands</div>;
  }
  const view = render(<DelayedMenu />);
  const form = document.createElement('form');
  form.dataset.slot = 'prompt-input';
  form.innerHTML = '<div data-slot="prompt-input-content"><button type="button">Command</button></div>';
  trigger = form.querySelector('button');
  trigger!.getBoundingClientRect = () => new DOMRect(40, 440, 32, 32);
  document.body.append(form);
  act(() => nextFrame(0));
  expect(observed).toContain(form);
  expect(observed).toContain(form.firstElementChild);
  expect(view.container.firstElementChild?.getAttribute('data-bottom')).toBe(String(window.innerHeight - 432));
  form.remove();
});
