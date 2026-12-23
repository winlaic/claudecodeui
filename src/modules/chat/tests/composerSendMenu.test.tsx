import assert from 'node:assert/strict';

import { render, screen } from '@testing-library/react';
import { test, vi } from 'vitest';

import '@/modules/i18n';
import ComposerSendMenu from '@/modules/chat/composer/ComposerSendMenu';

test('secondary delivery choices live on the primary button context area, with no separate trigger', () => {
  const onSelect = vi.fn();
  render(<ComposerSendMenu state="responding" hasInput supportsSideQuestions onSelect={onSelect}>
    <button type="button" aria-label="Steer">Primary action</button>
  </ComposerSendMenu>);
  assert.ok(screen.getByRole('button', { name: 'Steer' }));
  assert.ok(screen.queryByRole('button', { name: 'Send options' }) === null);
  assert.equal(document.querySelector('.composer-send-context')?.getAttribute('data-available'), 'true');
});

test('the context area is disabled without input and exposes no standalone menu control', () => {
  render(<ComposerSendMenu state="responding" hasInput={false} isAvailable={false} onSelect={vi.fn()}>
    <button type="button" aria-label="Stop">Stop</button>
  </ComposerSendMenu>);
  assert.equal(document.querySelector('.composer-send-context')?.getAttribute('data-available'), 'false');
  assert.ok(screen.getByRole('button', { name: 'Stop' }));
  assert.equal(screen.queryByRole('menu'), null);
});
