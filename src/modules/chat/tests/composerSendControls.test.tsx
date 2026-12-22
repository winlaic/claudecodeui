import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';

import '@/modules/i18n';
import ComposerSendControls from '@/modules/chat/composer/ComposerSendControls';
import { PromptInput } from '@/modules/chat/composer/PromptInput';

function controls(overrides: Partial<ComponentProps<typeof ComposerSendControls>> = {}) {
  const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
  const onAbortSession = vi.fn(); const onStopRecording = vi.fn(); const onSelect = vi.fn();
  const props: ComponentProps<typeof ComposerSendControls> = {
    state: 'idle', hasInput: true, hasText: true, canSteer: false,
    supportsSteering: false, supportsSideQuestions: false, canAbortSession: true,
    sendByCtrlEnter: false, onSubmit, onAbortSession, onStopRecording, onSelect, ...overrides,
  };
  const view = render(<PromptInput onSubmit={onSubmit}><ComposerSendControls {...props} /></PromptInput>);
  return { onSubmit, onAbortSession, onStopRecording, onSelect,
    rerender: (next: Partial<ComponentProps<typeof ComposerSendControls>>) => view.rerender(
      <PromptInput onSubmit={onSubmit}><ComposerSendControls {...props} {...next} /></PromptInput>),
  };
}

it('idle has one labelled button and submits through the existing form', () => {
  const view = controls();
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(view.onSubmit).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Send options' })).toBeNull();
  expect(screen.queryByRole('menu')).toBeNull();
});

it('clearing input closes and hides the menu, and restores the single Stop button', () => {
  const view = controls({ state: 'responding' });
  fireEvent.click(screen.getByRole('button', { name: 'Send options' }));
  expect(screen.getByRole('menu')).toBeTruthy();
  view.rerender({ hasInput: false, hasText: false });
  expect(screen.queryByRole('button', { name: 'Send options' })).toBeNull();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
  expect(screen.getByRole('group').getAttribute('data-has-menu')).toBe('false');
  view.rerender({ hasInput: true, hasText: true });
  expect(screen.getByRole('group').getAttribute('data-has-menu')).toBe('true');
  expect(screen.getByRole('button', { name: 'Send options' }).getAttribute('aria-expanded')).toBe('false');
  view.rerender({ state: 'idle', hasInput: true, hasText: true });
  expect(screen.queryByRole('button', { name: 'Send options' })).toBeNull();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
  view.rerender({ state: 'responding', hasInput: false, hasText: false });
  expect(screen.queryByRole('button', { name: 'Send options' })).toBeNull();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
});

it('the primary steering button submits directly while the right half only opens the menu', () => {
  const view = controls({ state: 'responding', supportsSteering: true, canSteer: true });
  const primary = screen.getByRole('button', { name: 'Steer' });
  expect(primary.querySelector('.lucide-corner-up-right')).not.toBeNull();
  expect(primary.getAttribute('data-variant')).toBeNull();
  expect(primary.className).toContain('lg-glass');
  expect(primary.getAttribute('data-tint')).not.toBeNull();
  expect(primary.getAttribute('style')).toContain('color: rgb(255, 255, 255)');
  expect(primary.getAttribute('style')).toContain('--lg-glass');
  fireEvent.click(primary);
  expect(view.onSubmit).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('menu')).toBeNull();
  const options = screen.getByRole('button', { name: 'Send options' });
  expect(options.className).toContain('lg-glass');
  expect(options.getAttribute('data-icon')).toBe('only');
  expect(options.hasAttribute('data-destructive')).toBe(false);
  fireEvent.click(options);
  expect(view.onSubmit).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('menuitem', { name: /^Queue/ }));
  expect(view.onSelect).toHaveBeenCalledTimes(1);
  expect(view.onSelect).toHaveBeenCalledWith('queue');
});

it('a slash command keeps the normal submission path while explicit steering remains available in the menu', () => {
  const view = controls({ state: 'responding', supportsSteering: true, canSteer: false });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(view.onSubmit).toHaveBeenCalledTimes(1);
  expect(view.onSelect).not.toHaveBeenCalled();
});

it('an empty running composer retains one-tap Stop without the redundant options menu', () => {
  const view = controls({ state: 'responding', hasInput: false, hasText: false });
  const stop = screen.getByRole('button', { name: 'Stop' });
  expect(stop.hasAttribute('data-destructive')).toBe(true);
  fireEvent.click(stop);
  expect(view.onAbortSession).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Send options' })).toBeNull();
  expect(screen.queryByRole('menu')).toBeNull();
});

it('keeps both action layers mounted for a reversible stop/steer crossfade', () => {
  const view = controls({ state: 'responding', supportsSteering: true, canSteer: true, hasInput: false });
  const primary = screen.getByRole('button', { name: 'Stop' });
  const stop = primary.querySelector('[data-action="stop"]');
  const steer = primary.querySelector('[data-action="steer"]');
  expect(stop?.getAttribute('data-active')).toBe('true');
  expect(steer?.getAttribute('data-active')).toBe('false');
  view.rerender({ hasInput: true });
  expect(screen.getByRole('button', { name: 'Steer' })).toBe(primary);
  expect(primary.querySelector('[data-action="stop"]')).toBe(stop);
  expect(primary.querySelector('[data-action="steer"]')).toBe(steer);
  expect(steer?.getAttribute('data-active')).toBe('true');
  view.rerender({ hasInput: false });
  expect(stop?.getAttribute('data-active')).toBe('true');
  expect(steer?.getAttribute('data-active')).toBe('false');
});

it('a non-interruptible session disables the primary Stop', () => {
  const view = controls({ state: 'responding', hasInput: false, canAbortSession: false });
  const stop = screen.getByRole('button', { name: 'Stop' });
  expect((stop as HTMLButtonElement).disabled).toBe(true); fireEvent.click(stop);
  expect(view.onAbortSession).not.toHaveBeenCalled();
});

it('background work submits normally and still exposes explicit Queue', () => {
  const view = controls({ state: 'background' });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(view.onSubmit).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Send options' }));
  fireEvent.click(screen.getByRole('menuitem', { name: /^Queue/ }));
  expect(view.onSelect).toHaveBeenCalledTimes(1);
  expect(view.onSelect).toHaveBeenCalledWith('queue');
});

it('recording retains its own stop-and-send action without displaying agent options', () => {
  const view = controls({ state: 'recording', hasInput: false });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(view.onStopRecording).toHaveBeenCalledTimes(1);
  expect(view.onAbortSession).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Send options' })).toBeNull();
});

it('transcription cannot submit or abort the agent', () => {
  const view = controls({ state: 'transcribing' });
  expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(view.onSubmit).not.toHaveBeenCalled();
  expect(view.onAbortSession).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Send options' })).toBeNull();
});
