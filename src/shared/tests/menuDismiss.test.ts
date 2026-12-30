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

for (const className of ['lg-menu-card', 'lg-context-menu-card']) test(`${className} selection consumes the trailing gesture after unmount while preserving programmatic selection`, () => {
  const card = document.createElement('div'); card.className = className;
  const row = document.createElement('button'); card.append(row);
  const image = document.createElement('button'); document.body.append(card, image);
  const activated = vi.fn();
  for (const type of ['mousedown', 'mouseup', 'touchend', 'click']) image.addEventListener(type, activated);
  const selected = vi.fn();
  const cleanup = listenForOutsideMenuPress(() => [card], vi.fn());
  row.addEventListener('click', () => { selected(); cleanup(); card.remove(); });
  // Glisse chooses synchronously on pointerup; the OS click arrives after the selected row no longer exists.
  card.addEventListener('pointerup', () => row.click());
  const release = new MouseEvent('pointerup', { bubbles: true, cancelable: true, button: 0 });
  Object.defineProperty(release, 'isPrimary', { value: true });
  row.dispatchEvent(release);
  expect(selected).toHaveBeenCalledTimes(1);
  fireEvent.mouseDown(image); fireEvent.mouseUp(image); fireEvent.touchEnd(image); fireEvent.click(image, { detail: 1 });
  expect(activated).not.toHaveBeenCalled();
  fireEvent.pointerDown(image); fireEvent.click(image, { detail: 1 });
  expect(activated).toHaveBeenCalledTimes(1);
});

test('a fresh gesture or cancellation releases an unfinished selection guard without a timeout', () => {
  const card = document.createElement('div'); card.className = 'lg-menu-card'; document.body.append(card);
  const cleanup = listenForOutsideMenuPress(() => [card], vi.fn());
  const release = new MouseEvent('pointerup', { bubbles: true, button: 0 });
  Object.defineProperty(release, 'isPrimary', { value: true });
  card.dispatchEvent(release); cleanup(); card.remove();
  const target = document.createElement('button'); document.body.append(target);
  const click = vi.fn(); target.addEventListener('click', click);
  fireEvent.click(target, { detail: 0 });
  expect(click).toHaveBeenCalledTimes(1);
  fireEvent.pointerCancel(window);
  fireEvent.click(target, { detail: 1 });
  expect(click).toHaveBeenCalledTimes(2);
});

test('embedded controls receive their native click while the menu remains open', () => {
  const card = document.createElement('div');
  card.className = 'lg-menu-card';
  const button = document.createElement('button');
  button.dataset.menuControl = '';
  card.append(button);
  document.body.append(card);
  const cleanup = listenForOutsideMenuPress(() => [card], vi.fn());
  const click = vi.fn();
  button.addEventListener('click', click);
  const up = new MouseEvent('pointerup', { bubbles: true, button: 0 });
  Object.defineProperty(up, 'isPrimary', { value: true });
  button.dispatchEvent(up);
  fireEvent.click(button, { detail: 1 });
  expect(click).toHaveBeenCalledOnce();
  cleanup();
});
