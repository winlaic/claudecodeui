import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, renderHook } from '@testing-library/react';
import type { MouseEvent as ReactMouseEvent, TouchEvent as ReactTouchEvent } from 'react';

import { useQuickSettingsDrag } from '@/modules/quick-settings-panel/hooks/useQuickSettingsDrag';
import type { QuickSettingsHandleStyle } from '@/shared/types';

beforeEach(() => { localStorage.clear(); vi.stubGlobal('innerHeight', 800); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.body.style.cssText = ''; });

function handleButton(height: number) {
  const container = document.createElement('div');
  const button = document.createElement('button'); container.appendChild(button);
  Object.defineProperty(container, 'clientHeight', { value: height });
  Object.defineProperty(button, 'offsetParent', { value: container });
  return button;
}

function dragStart(button: HTMLButtonElement, y: number) {
  return { currentTarget: button, type: 'mousedown', clientY: y, stopPropagation() {} } as ReactMouseEvent<HTMLButtonElement>;
}

function anchorY(style: QuickSettingsHandleStyle, isMobile: boolean, height: number) {
  const value = isMobile ? style.bottom : style.top;
  const pixels = typeof value === 'string' && value.endsWith('%') ? Number.parseFloat(value) * height / 100 : Number.parseFloat(String(value));
  return isMobile ? height - pixels : pixels;
}

for (const isMobile of [false, true]) it(`moves with the pointer inside a keyboard-reduced workspace, mobile=${isMobile}`, () => {
  const height = 400;
  const { result } = renderHook(() => useQuickSettingsDrag({ isMobile }));
  const before = anchorY(result.current.handleStyle, isMobile, height);
  expect(before).toBe(height / 2);
  act(() => result.current.startDrag(dragStart(handleButton(height), 100)));
  fireEvent.mouseMove(document, { clientY: 180 });
  expect(anchorY(result.current.handleStyle, isMobile, height) - before).toBe(80);
  expect(result.current.isDragging).toBe(true);
  fireEvent.mouseUp(document);
  expect(result.current.isDragging).toBe(false);
  expect(result.current.consumeSuppressedClick()).toBe(true);
  expect(result.current.consumeSuppressedClick()).toBe(false);
  expect(document.body.style.cursor).toBe('');
});

it('uses the new workspace for a later drag and keeps the stored preference', () => {
  const { result } = renderHook(() => useQuickSettingsDrag({ isMobile: true }));
  act(() => result.current.startDrag(dragStart(handleButton(400), 100)));
  fireEvent.mouseMove(document, { clientY: 180 }); fireEvent.mouseUp(document);
  const before = anchorY(result.current.handleStyle, true, 600);
  act(() => result.current.startDrag(dragStart(handleButton(600), 100)));
  fireEvent.mouseMove(document, { clientY: 160 }); fireEvent.mouseUp(document);
  expect(anchorY(result.current.handleStyle, true, 600) - before).toBe(60);
  expect(JSON.parse(localStorage.getItem('quickSettingsHandlePosition')!)).toEqual({ y: 20 });
});

it('allows a tap without moving the handle or suppressing the drawer toggle', () => {
  const { result } = renderHook(() => useQuickSettingsDrag({ isMobile: true }));
  act(() => result.current.startDrag(dragStart(handleButton(400), 100)));
  fireEvent.mouseMove(document, { clientY: 104 }); fireEvent.mouseUp(document);
  expect(result.current.isDragging).toBe(false);
  expect(result.current.consumeSuppressedClick()).toBe(false);
  expect(anchorY(result.current.handleStyle, true, 400)).toBe(200);
});

it('drags by the actual touch distance and releases the body scroll lock', () => {
  const { result } = renderHook(() => useQuickSettingsDrag({ isMobile: true }));
  act(() => result.current.startDrag({ currentTarget: handleButton(400), type: 'touchstart',
    touches: [{ clientY: 100 }], stopPropagation() {} } as unknown as ReactTouchEvent<HTMLButtonElement>));
  const move = new Event('touchmove', { bubbles: true, cancelable: true });
  Object.defineProperty(move, 'touches', { value: [{ clientY: 180 }] });
  act(() => document.dispatchEvent(move));
  expect(anchorY(result.current.handleStyle, true, 400)).toBe(280);
  expect(move.defaultPrevented).toBe(true);
  expect(document.body.style.position).toBe('fixed');
  fireEvent.touchEnd(document);
  expect(document.body.style.position).toBe('');
  expect(result.current.consumeSuppressedClick()).toBe(true);
});

it('releases a cancelled touch without leaving the blue grip or swallowing the next activation', () => {
  const { result } = renderHook(() => useQuickSettingsDrag({ isMobile: true }));
  act(() => result.current.startDrag({ currentTarget: handleButton(400), type: 'touchstart',
    touches: [{ clientY: 100 }], stopPropagation() {} } as unknown as ReactTouchEvent<HTMLButtonElement>));
  const move = new Event('touchmove', { bubbles: true, cancelable: true });
  Object.defineProperty(move, 'touches', { value: [{ clientY: 180 }] });
  act(() => document.dispatchEvent(move));
  fireEvent.touchCancel(document);
  expect(result.current.isDragging).toBe(false);
  expect(document.body.style.position).toBe('');
  expect(result.current.consumeSuppressedClick()).toBe(false);
});
