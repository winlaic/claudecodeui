import assert from 'node:assert/strict';

import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, test, vi } from 'vitest';

import '@/modules/i18n';
import ComposerSendMenu from '@/modules/chat/composer/ComposerSendMenu';

/**
 * Two review fixes on `ComposerSendMenu`:
 *
 * - Stop uses `text-destructive`; ordinary Send uses the normal foreground.
 * - A new `hasText` prop, defaulting to `hasInput`, alone gates the side question: an
 *   attachment-only composer (`hasInput` true, `hasText` false) still enables
 *   Queue but disables the side question.
 */

type SendMenuState = 'responding' | 'background';
type SendMenuChoice = 'queue' | 'steer' | 'sideQuestion' | 'stop' | 'send';

const open = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Send options' }));
  return screen.getByRole('menu');
};

const items = (menu: HTMLElement) => Array.from(menu.querySelectorAll<HTMLElement>('[role^="menuitem"]'));
const labelOf = (item: HTMLElement) => {
  const text = item.textContent ?? '';
  for (const label of ['Queue', 'Side question', 'Stop', 'Send']) {
    if (text.startsWith(label)) return label;
  }
  return text;
};
const item = (menu: HTMLElement, label: string) => {
  const found = items(menu).find((row) => labelOf(row) === label);
  assert.ok(found, `the menu has a "${label}" row`);
  return found;
};
const isDisabled = (row: HTMLElement) =>
  (row as HTMLButtonElement).disabled || row.getAttribute('aria-disabled') === 'true';
const classesOf = (row: HTMLElement): string[] => (row.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);

afterEach(() => {
  vi.restoreAllMocks();
});

for (const [state, label, destructive] of [
  ['responding', 'Stop', true],
  ['background', 'Send', false],
] as const) {
  test(`the last row while ${state} uses its action's foreground color`, () => {
    render(<ComposerSendMenu state={state as SendMenuState} hasInput onSelect={vi.fn<(choice: SendMenuChoice) => void>()} />);
    const menu = open();
    const row = item(menu, label);

    const classes = classesOf(row);
    assert.equal(classes.includes('text-destructive'), destructive, `${label} matches its action's color`);
    assert.ok(!classes.includes('text-destructive-foreground'), `${label} uses a legible foreground`);
  });
}

test('hasText false with hasInput true disables Side question but leaves Queue enabled', () => {
  const onSelect = vi.fn<(choice: SendMenuChoice) => void>();
  render(<ComposerSendMenu state="responding" hasInput hasText={false} supportsSideQuestions onSelect={onSelect} />);
  const menu = open();

  assert.ok(isDisabled(item(menu, 'Side question')), 'Side question is disabled without text');
  assert.ok(!isDisabled(item(menu, 'Queue')), 'Queue stays enabled on an attachment alone');

  fireEvent.click(item(menu, 'Side question'));
  assert.equal(onSelect.mock.calls.length, 0, 'a disabled Side question does nothing');

  fireEvent.click(item(menu, 'Queue'));
  assert.equal(onSelect.mock.calls.length, 1);
});
