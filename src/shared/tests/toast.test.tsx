import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';

import { useToast } from '@/shared/hooks/useToast';
import { Toast } from '@/shared/ui/Toast';
import { liquidGlassPreferenceCss } from '@/shared/utils';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });
test('shared warning feedback remains visible for the existing three-second lifetime and repeated messages reset it', () => {
  vi.useFakeTimers();
  const view = renderHook(useToast);
  act(() => view.result.current.showToast('Existing project selected', 'warning'));
  act(() => vi.advanceTimersByTime(2000));
  expect(view.result.current.toast[0]?.type).toBe('warning');
  act(() => view.result.current.showToast('Existing project selected', 'warning'));
  act(() => vi.advanceTimersByTime(2000));
  expect(view.result.current.toast).toEqual([{ message: 'Existing project selected', type: 'warning' }]);
  act(() => vi.advanceTimersByTime(1000));
  expect(view.result.current.toast).toEqual([]);
});

test('independent messages expire separately and unmount clears pending timers', () => {
  vi.useFakeTimers();
  const view = renderHook(useToast);
  act(() => view.result.current.showToast('First', 'success'));
  act(() => vi.advanceTimersByTime(1000));
  act(() => view.result.current.showToast('Second', 'error'));
  expect(view.result.current.toast).toHaveLength(2);
  act(() => vi.advanceTimersByTime(2000));
  expect(view.result.current.toast.map(item => item.message)).toEqual(['Second']);
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test('persistent and transient publishers share one channel and survive another publisher leaving', () => {
  const first = render(<Toast toast={{ message: 'Reconnecting', type: 'info' }} />);
  const second = render(<Toast toast={[{ message: 'Loading', type: 'loading' }, { message: 'Saved', type: 'success' }]} />);
  expect(document.querySelectorAll('.toast-channel')).toHaveLength(1);
  expect(document.querySelectorAll('.toast-channel > .toast-notice')).toHaveLength(3);
  first.unmount();
  expect(document.querySelectorAll('.toast-channel > .toast-notice')).toHaveLength(2);
  second.unmount();
  expect(document.querySelector('.toast-channel')).toBeNull();
});

test('passive notifications share the configured blur and disable it completely at zero', () => {
  expect(liquidGlassPreferenceCss({ blur: 7 })).toContain('--notification-backdrop-filter:blur(7px)');
  expect(liquidGlassPreferenceCss({ blur: 0 })).toContain('--notification-backdrop-filter:none');
});

test('the live channel is ready before feedback and Strict Mode does not leak duplicate hosts', () => {
  const view = render(<StrictMode><Toast toast={null} /></StrictMode>);
  expect(document.querySelectorAll('.toast-channel[aria-live="polite"]')).toHaveLength(1);
  expect(document.querySelector('.toast-channel')!.children).toHaveLength(0);
  view.rerender(<StrictMode><Toast toast={{ message: 'Reconnecting', type: 'info' }} /></StrictMode>);
  expect(screen.getAllByRole('status')).toHaveLength(1);
  view.rerender(<StrictMode><Toast toast={null} /></StrictMode>);
  expect(document.querySelectorAll('.toast-channel')).toHaveLength(1);
  expect(screen.queryByRole('status')).toBeNull();
  view.unmount();
  expect(document.querySelector('.toast-channel')).toBeNull();
});

test('phone notices align their first capsule with the controls, including wrapping and removal; desktop stays below the header', async () => {
  let phone = true;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute('data-workspace-top-controls')) return new DOMRect(12, 44, 366, 40);
    return this.matches('.workspace-header') ? new DOMRect(0, phone ? 32 : 0, 390, phone ? 0 : 57) : new DOMRect();
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.textContent === 'Wrapped notice' ? 60 : 40;
  });
  const header = <header className="workspace-header"><div data-workspace-top-controls /></header>;
  const view = render(<>{header}<Toast toast={{ message: 'Reconnecting', type: 'info' }} /></>);
  await act(async () => {});
  const channel = document.querySelector<HTMLElement>('.toast-channel')!;
  expect(channel.style.top).toBe('44px');
  view.rerender(<>{header}<Toast toast={[{ message: 'Reconnecting', type: 'info' }, { message: 'Wrapped notice', type: 'warning' }]} /></>);
  await act(async () => {});
  expect(channel.style.top).toBe('44px');
  view.rerender(<>{header}<Toast toast={[{ message: 'Wrapped notice', type: 'warning' }, { message: 'Reconnecting', type: 'info' }]} /></>);
  await act(async () => {});
  expect(channel.style.top).toBe('34px');
  view.rerender(<>{header}<Toast toast={{ message: 'Reconnecting', type: 'info' }} /></>);
  await act(async () => {});
  expect(channel.style.top).toBe('44px');
  // WorkspaceHeader unmounts the floating controls when the layout becomes docked.
  phone = false;
  view.rerender(<><header className="workspace-header" /><Toast toast={{ message: 'Reconnecting', type: 'info' }} /></>);
  act(() => { window.dispatchEvent(new Event('resize')); });
  expect(channel.style.top).toBe('65px');
});

test('warning and error toasts retain appropriate accessible feedback semantics in a body portal', () => {
  const view = render(<Toast toast={{message:'Existing project selected',type:'warning'}} />);
  expect(screen.getByRole('status').textContent).toBe('Existing project selected');
  view.rerender(<Toast toast={{message:'Could not save',type:'error'}} />);
  expect(screen.getByRole('alert').textContent).toBe('Could not save');
});
