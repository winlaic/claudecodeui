import { fireEvent } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { listenForOutsideMenuPress } from '@/shared/utils';

afterEach(() => { fireEvent.pointerCancel(window); document.body.replaceChildren(); });

test('an outside press is consumed through click after unmount and focus restoration', () => {
  const menu = document.createElement('div');
  const target = document.createElement('button');
  document.body.append(menu, target);
  const clicked = vi.fn(); target.addEventListener('click', clicked);
  const cleanup = listenForOutsideMenuPress(() => [menu], () => {
    cleanup();
    menu.remove();
    target.dispatchEvent(new FocusEvent('blur'));
  });
  fireEvent.pointerDown(target); fireEvent.mouseDown(target); fireEvent.pointerUp(target); fireEvent.click(target);
  expect(clicked).not.toHaveBeenCalled();
  fireEvent.pointerDown(target); fireEvent.click(target);
  expect(clicked).toHaveBeenCalledTimes(1);
});

test('internal presses stay interactive and pointer cancellation releases the dismissal gesture', () => {
  const menu = document.createElement('button'); document.body.append(menu);
  const dismiss = vi.fn(); const cleanup = listenForOutsideMenuPress(() => [menu], dismiss);
  fireEvent.pointerDown(menu); fireEvent.click(menu);
  expect(dismiss).not.toHaveBeenCalled();
  fireEvent.pointerDown(document.body); cleanup(); fireEvent.pointerCancel(window);
  const click = vi.fn(); menu.addEventListener('click', click); fireEvent.click(menu);
  expect(click).toHaveBeenCalledTimes(1);
});

test('a keyboard or assistive click outside dismisses without activating the target', () => {
  const dismiss = vi.fn(), click = vi.fn();
  const target = document.createElement('button'); document.body.append(target); target.addEventListener('click', click);
  const cleanup = listenForOutsideMenuPress(() => [], dismiss);
  fireEvent.click(target, { detail: 0 });
  expect(dismiss).toHaveBeenCalledTimes(1); expect(click).not.toHaveBeenCalled();
  cleanup();
});
