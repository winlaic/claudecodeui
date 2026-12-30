import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import '@/modules/i18n';
import { BackgroundActivityMenu } from '@/modules/chat/composer/BackgroundActivityMenu';
import { useNativeBackgroundActivities } from '@/modules/chat/hooks/useNativeBackgroundActivities';
import { api } from '@/shared/api';
import type { NativeSessionActivity } from '@/shared/types';

const response = (data: unknown, status = 200) => new Response(JSON.stringify({ success: status === 200, data, error: status === 200 ? undefined : { message: 'Native stop rejected' } }), { status });
const task = (id: string, status: NativeSessionActivity['status'] = 'running'): NativeSessionActivity => ({ id, kind: 'agent', label: 'Agent ' + id, status, nativeSessionId: id, turnId: 'turn-' + id });
afterEach(() => vi.restoreAllMocks());

it('the closed trigger counts running native tasks, and its bounded popover toggles without creating another list', async () => {
  const activities = Array.from({ length: 50 }, (_, index) => task(String(index), index < 40 ? 'running' : 'idle'));
  vi.spyOn(api.sessionActivities, 'read').mockImplementation(async () => response(activities));
  render(<BackgroundActivityMenu context={{ sessionId: 'session-a', available: true, onRefresh: vi.fn().mockResolvedValue(undefined) }} />);
  const trigger = screen.getByRole('button', { name: 'Background activity' });
  await waitFor(() => expect(trigger.querySelector('.composer-count-badge')?.textContent).toBe('40'));
  expect(trigger.getAttribute('data-icon')).toBe('only');
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(trigger);
  const popover = screen.getByRole('dialog', { name: 'Background activity' });
  expect(screen.getAllByRole('button', { name: /^End task:/ })).toHaveLength(40);
  expect(popover.querySelector('.overflow-y-auto')).not.toBeNull();
  expect(screen.getByText('Agent 49')).toBeTruthy();
  fireEvent.click(trigger);
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(trigger); fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('ending a native task waits for confirmation and refreshes the running count', async () => {
  let activities = [task('one'), task('two', 'idle')];
  vi.spyOn(api.sessionActivities, 'read').mockImplementation(async () => response(activities));
  const stop = vi.spyOn(api.sessionActivities, 'stop').mockImplementation(async () => { activities = [task('two', 'idle')]; return response({ stopped: true }); });
  const onRefresh = vi.fn().mockResolvedValue(undefined);
  render(<BackgroundActivityMenu context={{ sessionId: 'session-a', available: true, onRefresh }} />);
  const trigger = screen.getByRole('button', { name: 'Background activity' });
  await waitFor(() => expect(trigger.querySelector('.composer-count-badge')?.textContent).toBe('1'));
  fireEvent.click(trigger); fireEvent.click(screen.getByRole('button', { name: 'End task: Agent one' }));
  await waitFor(() => expect(onRefresh).toHaveBeenCalledOnce());
  expect(stop).toHaveBeenCalledWith('session-a', 'one');
  expect(screen.queryByText('Agent one')).toBeNull();
  expect(trigger.textContent).toBe('');
});

it('a rejected stop keeps the last confirmed native task instead of hiding it optimistically', async () => {
  vi.spyOn(api.sessionActivities, 'read').mockImplementation(async () => response([task('one')]));
  vi.spyOn(api.sessionActivities, 'stop').mockResolvedValue(response({}, 409));
  const hook = renderHook(() => useNativeBackgroundActivities('session-a', true, true, vi.fn()));
  await waitFor(() => expect(hook.result.current.activities).toHaveLength(1));
  await act(async () => hook.result.current.stop(task('one')));
  expect(hook.result.current.activities).toHaveLength(1);
  expect(hook.result.current.error).toContain('Native stop rejected');
});

it('navigation aborts stale native reads and never shows another session’s tasks', async () => {
  let complete!: (value: Response) => void;
  const signals: AbortSignal[] = [];
  vi.spyOn(api.sessionActivities, 'read').mockImplementation((id, options) => {
    signals.push(options!.signal!);
    return id === 'session-a' ? new Promise((resolve) => { complete = resolve; }) : Promise.resolve(response([task('two')]));
  });
  const onChanged = vi.fn();
  const hook = renderHook(({ id }) => useNativeBackgroundActivities(id, true, false, onChanged), { initialProps: { id: 'session-a' } });
  await waitFor(() => expect(typeof complete).toBe('function'));
  hook.rerender({ id: 'session-b' });
  await waitFor(() => expect(hook.result.current.activities.map((activity) => activity.id)).toEqual(['two']));
  await act(async () => complete(response([task('one')])));
  expect(signals[0]!.aborted).toBe(true);
  expect(hook.result.current.activities.map((activity) => activity.id)).toEqual(['two']);
});
