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
  expect(animate).toHaveBeenLastCalledWith([
    { height: '100px', '--composer-resize-offset': '100px' },
    { height: '200px', '--composer-resize-offset': '0px' },
  ], expect.objectContaining({ duration: 180 }));
  formHeight = 130; contentHeight = 78;
  act(() => notify([], {} as ResizeObserver));
  expect(animate).toHaveBeenLastCalledWith([
    { height: '130px', '--composer-resize-offset': '-50px' },
    { height: '80px', '--composer-resize-offset': '0px' },
  ], expect.anything());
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

test('phone height uses measured controls and viewport space without feeding back the shell animation', () => {
  const viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: 500 });
  const phone = Object.assign(new EventTarget(), { matches: true });
  const notifications: ResizeObserverCallback[] = [];
  let animatedExtra = 0;
  let queuedHeight = 0;
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('matchMedia', () => phone);
  vi.stubGlobal('ResizeObserver', class { constructor(callback: ResizeObserverCallback) { notifications.push(callback); } observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.matches('.chat-composer-shell')) return 300 + animatedExtra + queuedHeight;
    if (this.tagName === 'FORM') return 280 + animatedExtra;
    return this.matches('.cm-scroller') ? 180 : 280;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, 0, 390, this.matches('.liquid-main') ? 500 : this.matches('[data-workspace-top-controls]') ? 52 : this.matches('.workspace-header') ? 0 : this.offsetHeight);
  });
  function PhoneComposer() {
    const { formRef, contentRef } = useComposerHeightMotion();
    return <div className="liquid-main"><header className="workspace-header"><div data-workspace-top-controls /></header><div className="chat-composer-shell">
      <form ref={formRef}><div ref={contentRef}><div className="composer-editor"><div className="cm-scroller" /></div></div></form>
    </div></div>;
  }
  const view = render(<PhoneComposer />);
  const form = view.container.querySelector('form')!;
  const maxHeight = () => form.style.getPropertyValue('--composer-editor-max-height');
  expect(maxHeight()).toBe('312px');
  act(() => { viewport.height = 350; viewport.dispatchEvent(new Event('resize')); });
  expect(maxHeight()).toBe('162px');
  act(() => { animatedExtra = 100; notifications[0]([], {} as ResizeObserver); });
  expect(maxHeight()).toBe('162px');
  act(() => { queuedHeight = 80; notifications[0]([], {} as ResizeObserver); });
  expect(maxHeight()).toBe('82px');
  act(() => { phone.matches = false; phone.dispatchEvent(new Event('change')); });
  expect(maxHeight()).toBe('');
});
