import type { ComponentProps } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import '@/modules/i18n';
import ComposerSendControls from '@/modules/chat/composer/ComposerSendControls';
import { PromptInput } from '@/modules/chat/composer/PromptInput';

function controls(overrides: Partial<ComponentProps<typeof ComposerSendControls>> = {}) {
  const onSubmit = vi.fn();
  const onAbortSession = vi.fn();
  const onStopRecording = vi.fn();
  const onSelect = vi.fn();
  const props: ComponentProps<typeof ComposerSendControls> = {
    state: 'idle', hasInput: true, hasText: true, canSteer: false, canAbortSession: true,
    supportsSideQuestions: false, onSubmit, onAbortSession, onStopRecording, onSelect, ...overrides,
  };
  const view = render(<PromptInput onSubmit={onSubmit}><ComposerSendControls {...props} /></PromptInput>);
  return { onSubmit, onAbortSession, onStopRecording, onSelect,
    rerender: (next: Partial<ComponentProps<typeof ComposerSendControls>>) => view.rerender(
      <PromptInput onSubmit={onSubmit}><ComposerSendControls {...props} {...next} /></PromptInput>),
  };
}

it('uses one icon-only circular primary button for Send', () => {
  const view = controls();
  const send = screen.getByRole('button', { name: 'Send' });
  expect(send.className).toContain('composer-send-primary');
  expect(send.className).toContain('lg-glass');
  expect(send.getAttribute('data-glass-halo')).toBe('off');
  expect(send.querySelector('.lucide-send-horizontal, .lucide-send')).not.toBeNull();
  expect(screen.queryByRole('button', { name: 'Send options' })).toBeNull();
  fireEvent.submit(send.closest('form')!);
  expect(view.onSubmit).toHaveBeenCalledTimes(1);
});

it('clicking the running primary action steers while the same control owns context options', () => {
  controls({ state: 'responding', canSteer: true, supportsSideQuestions: true });
  const primary = screen.getByRole('button', { name: 'Steer' });
  expect(primary.querySelector('.lucide-corner-up-right')).not.toBeNull();
  fireEvent.click(primary);
  expect(screen.getByRole('group').querySelector('.composer-send-context')?.getAttribute('data-available')).toBe('true');
});

it('keeps stop and steer icon layers mounted for a reversible crossfade', () => {
  const view = controls({ state: 'responding', hasInput: false });
  const primary = screen.getByRole('button', { name: 'Stop' });
  expect(primary.getAttribute('data-glass-halo')).toBe('off');
  const stop = primary.querySelector('[data-action="stop"]');
  const steer = primary.querySelector('[data-action="steer"]');
  expect(stop?.getAttribute('data-active')).toBe('true');
  view.rerender({ hasInput: true, canSteer: true });
  expect(screen.getByRole('button', { name: 'Steer' })).toBe(primary);
  expect(primary.getAttribute('data-glass-halo')).toBe('off');
  expect(primary.querySelector('[data-action="stop"]')).toBe(stop);
  expect(steer?.getAttribute('data-active')).toBe('true');
  view.rerender({ hasInput: false });
  expect(stop?.getAttribute('data-active')).toBe('true');
});

it('keeps one-tap Stop for an empty running composer and disables it when the turn cannot be interrupted', () => {
  const view = controls({ state: 'responding', hasInput: false, hasText: false });
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  expect(view.onAbortSession).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('menu')).toBeNull();
  view.rerender({ canAbortSession: false });
  expect((screen.getByRole('button', { name: 'Stop' }) as HTMLButtonElement).disabled).toBe(true);
});

it('background work sends directly and keeps context options on that same button', () => {
  const view = controls({ state: 'background', supportsSideQuestions: true });
  fireEvent.submit(screen.getByRole('button', { name: 'Send' }).closest('form')!);
  expect(view.onSubmit).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('group').querySelector('.composer-send-context')?.getAttribute('data-available')).toBe('true');
});

it('recording keeps stop-and-send; transcription cannot submit or abort', () => {
  const recording = controls({ state: 'recording', hasInput: false });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(recording.onStopRecording).toHaveBeenCalledTimes(1);
  const transcribing = controls({ state: 'transcribing' });
  expect((screen.getAllByRole('button', { name: 'Send' }).at(-1) as HTMLButtonElement).disabled).toBe(true);
  expect(transcribing.onAbortSession).not.toHaveBeenCalled();
});
