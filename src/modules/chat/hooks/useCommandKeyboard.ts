import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';

type VirtualKeyboard = { boundingRect: DOMRect; hide(): void; show(): void };

/** The command palette replaces the soft keyboard while the composer keeps its caret and selection. */
export function useCommandKeyboard(isOpen: boolean, scope: string, inputRef: RefObject<HTMLElement | null>) {
  const viewport = useRef({ width: window.innerWidth, height: window.innerHeight });
  // Only a deliberately replaced keyboard may reopen when the palette closes.
  const suspended = useRef<{ element: HTMLElement; inputMode: string; policy: string | null; reopen: boolean; keyboard?: VirtualKeyboard } | null>(null);

  useEffect(() => {
    const measure = () => {
      viewport.current = { width: window.innerWidth, height: viewport.current.width === window.innerWidth
        ? Math.max(viewport.current.height, window.innerHeight) : window.innerHeight };
    };
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  const restore = useCallback((show: boolean) => {
    const saved = suspended.current;
    if (!saved) return;
    suspended.current = null;
    saved.element.inputMode = saved.inputMode;
    if (show && saved.reopen && saved.element === inputRef.current && document.activeElement === saved.element) saved.keyboard?.show();
    if (saved.policy === null) saved.element.removeAttribute('virtualkeyboardpolicy');
    else saved.element.setAttribute('virtualkeyboardpolicy', saved.policy);
  }, [inputRef]);

  const suspend = useCallback(() => {
    const element = inputRef.current;
    if (isOpen || suspended.current || !element
      || !(navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches)) return;
    const keyboard = (navigator as Navigator & { virtualKeyboard?: VirtualKeyboard }).virtualKeyboard;
    const visibleHeight = window.visualViewport?.height ?? window.innerHeight;
    const keyboardOpen = document.activeElement === element
      && ((keyboard?.boundingRect.height ?? 0) > 0 || viewport.current.height - visibleHeight > 100);
    suspended.current = { element, inputMode: element.inputMode, policy: element.getAttribute('virtualkeyboardpolicy'), reopen: keyboardOpen, keyboard };
    element.inputMode = 'none';
    // shortcut: without VirtualKeyboard, inputmode is only a browser hint; require native API support for guaranteed IME control.
    element.setAttribute('virtualkeyboardpolicy', 'manual');
    // No blur/focus cycle: Android's keyboard API can hide the IME independently of the caret.
    if (keyboardOpen) keyboard?.hide();
  }, [inputRef, isOpen]);

  useLayoutEffect(() => { if (!isOpen) restore(true); }, [isOpen, restore]);
  // Navigating to another conversation must not reopen a keyboard for the old draft.
  useLayoutEffect(() => () => restore(false), [scope, restore]);

  return suspend;
}
