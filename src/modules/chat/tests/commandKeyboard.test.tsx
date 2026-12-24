import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useCommandKeyboard } from '@/modules/chat/hooks/useCommandKeyboard';

beforeEach(() => {
  vi.stubGlobal('innerHeight', 800);
  vi.stubGlobal('navigator', { maxTouchPoints: 1 });
});
afterEach(() => vi.unstubAllGlobals());

function setup({ visible = true, native = true, inputMode = 'text' } = {}) {
  const element = document.createElement('div');
  element.tabIndex = 0;
  element.inputMode = inputMode;
  document.body.append(element);
  element.focus();
  const ref = { current: element };
  const hide = vi.fn();
  const show = vi.fn();
  const keyboard = { boundingRect: { height: visible ? 300 : 0 }, hide, show };
  vi.stubGlobal('visualViewport', { height: visible ? 500 : 800 });
  Object.defineProperty(navigator, 'virtualKeyboard', { configurable: true, value: native ? keyboard : undefined });
  const hook = renderHook(({ open, scope }) => useCommandKeyboard(open, scope, ref), { initialProps: { open: false, scope: 'a' } });
  return { ...hook, element, hide, show };
}

it('replaces an open keyboard, retains focus and restores the original input attributes once', () => {
  const { result, rerender, element, hide, show } = setup();
  element.setAttribute('virtualkeyboardpolicy', 'auto');
  act(() => result.current());
  expect(hide).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(element);
  expect(element.inputMode).toBe('none');
  rerender({ open: true, scope: 'a' });
  act(() => result.current());
  expect(hide).toHaveBeenCalledOnce();
  rerender({ open: false, scope: 'a' });
  expect(show).toHaveBeenCalledOnce();
  expect(element.inputMode).toBe('text');
  expect(element.getAttribute('virtualkeyboardpolicy')).toBe('auto');
  rerender({ open: false, scope: 'a' });
  expect(show).toHaveBeenCalledOnce();
});

it('does not open a keyboard that was already closed', () => {
  const { result, rerender, element, hide, show } = setup({ visible: false });
  act(() => result.current());
  expect(element.inputMode).toBe('none');
  rerender({ open: true, scope: 'a' }); rerender({ open: false, scope: 'a' });
  expect(hide).not.toHaveBeenCalled();
  expect(show).not.toHaveBeenCalled();
  expect(element.inputMode).toBe('text');
});

it('suppresses the keyboard when the command button opens an unfocused composer', () => {
  const { result, rerender, element, hide, show } = setup({ visible: false });
  element.blur();
  act(() => result.current());
  element.focus();
  expect(element.inputMode).toBe('none');
  rerender({ open: true, scope: 'a' }); rerender({ open: false, scope: 'a' });
  expect(element.inputMode).toBe('text');
  expect(hide).not.toHaveBeenCalled();
  expect(show).not.toHaveBeenCalled();
});

it('does not reopen the old keyboard after navigation or unmount', () => {
  const { result, rerender, element, show, unmount } = setup();
  act(() => result.current());
  rerender({ open: true, scope: 'a' });
  rerender({ open: false, scope: 'b' });
  unmount();
  expect(show).not.toHaveBeenCalled();
  expect(element.inputMode).toBe('text');
  expect(element.hasAttribute('virtualkeyboardpolicy')).toBe(false);
});

it('restores attributes without refocusing an editor that was deliberately left', () => {
  const { result, rerender, element, show } = setup();
  act(() => result.current()); rerender({ open: true, scope: 'a' });
  element.blur(); rerender({ open: false, scope: 'a' });
  expect(show).not.toHaveBeenCalled();
  expect(document.activeElement).not.toBe(element);
  expect(element.inputMode).toBe('text');
});

it('handles layout-resizing keyboards and browsers without the keyboard API without a blur', () => {
  const { result, rerender, element } = setup({ visible: false, native: false, inputMode: 'search' });
  vi.stubGlobal('innerHeight', 500); vi.stubGlobal('visualViewport', { height: 500 });
  act(() => window.dispatchEvent(new Event('resize')));
  act(() => result.current());
  expect(element.inputMode).toBe('none');
  expect(document.activeElement).toBe(element);
  rerender({ open: true, scope: 'a' }); rerender({ open: false, scope: 'a' });
  expect(element.inputMode).toBe('search');
  expect(document.activeElement).toBe(element);
});

it('leaves desktop hardware-keyboard interaction alone', () => {
  vi.stubGlobal('navigator', { maxTouchPoints: 0 });
  const { result, element, hide } = setup();
  act(() => result.current());
  expect(hide).not.toHaveBeenCalled();
  expect(element.inputMode).toBe('text');
});

it('does not mistake a shorter landscape viewport for an open keyboard', () => {
  const { result, hide } = setup({ visible: false });
  vi.stubGlobal('innerWidth', 900); vi.stubGlobal('innerHeight', 400);
  vi.stubGlobal('visualViewport', { height: 400 });
  act(() => window.dispatchEvent(new Event('resize')));
  act(() => result.current());
  expect(hide).not.toHaveBeenCalled();
});
