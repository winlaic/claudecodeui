import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { useComposerHeightMotion } from '@/modules/chat/hooks/useComposerHeightMotion';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function Composer() {
  const { formRef, contentRef } = useComposerHeightMotion();
  return <form ref={formRef} style={{ border: '1px solid', padding: 0 }}><div ref={contentRef}>Input</div></form>;
}

test('grow and shrink animations retarget from the visible height and disconnect on unmount', () => {
  let notify!: ResizeObserverCallback;
  let formHeight = 100;
  let contentHeight = 98;
  const disconnect = vi.fn();
  vi.stubGlobal('ResizeObserver', class { constructor(callback: ResizeObserverCallback) { notify = callback; } observe() {} disconnect = disconnect; });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) { return { height: this.tagName === 'FORM' ? formHeight : contentHeight } as DOMRect; });
  const cancel = vi.fn();
  const animation = { cancel, playState: 'running' };
  const animate = vi.fn(() => animation);
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
  const view = render(<Composer />);
  act(() => notify([], {} as ResizeObserver));
  expect(animate).not.toHaveBeenCalled();
  contentHeight = 198;
  act(() => notify([], {} as ResizeObserver));
  expect(animate).toHaveBeenLastCalledWith([{ height: '100px' }, { height: '200px' }], expect.objectContaining({ duration: 180 }));
  formHeight = 130; contentHeight = 78;
  act(() => notify([], {} as ResizeObserver));
  expect(animate).toHaveBeenLastCalledWith([{ height: '130px' }, { height: '80px' }], expect.anything());
  expect(cancel).toHaveBeenCalledTimes(1);
  view.unmount(); expect(cancel).toHaveBeenCalledTimes(2); expect(disconnect).toHaveBeenCalled();
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
});

test('reduced motion keeps natural sizing without scheduling animation', () => {
  let notify!: ResizeObserverCallback;
  let height = 98;
  vi.stubGlobal('ResizeObserver', class { constructor(callback: ResizeObserverCallback) { notify = callback; } observe() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ height } as DOMRect));
  const animate = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
  render(<Composer />);
  act(() => notify([], {} as ResizeObserver));
  height = 200; act(() => notify([], {} as ResizeObserver));
  expect(animate).not.toHaveBeenCalled();
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
});
