import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { SessionNotificationsProvider, useOptionalSessionNotificationActions } from '@/modules/session-notifications';
import type { NotificationPreferencesState, Project, ServerEvent } from '@/shared/types';

const mocks = vi.hoisted(() => ({ preferences: vi.fn(), details: vi.fn() }));
vi.mock('@/shared/api', () => ({ api: { settings: { notificationPreferences: mocks.preferences }, sessionDetails: mocks.details } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key.split('.').pop() }) }));
const projects: Project[] = [
  { projectId: 'p1', displayName: 'Project A', fullPath: '/a', sessions: [{ id: 's1', summary: 'First conversation', provider: 'codex' }] },
  { projectId: 'p2', displayName: 'Project B', fullPath: '/b', sessions: [{ id: 's2', summary: 'Second conversation', provider: 'claude' }] },
];
const prefs = (inApp = false, browser = false): NotificationPreferencesState => ({
  channels: { inApp, browser, webPush: false, desktop: false, sound: true },
  events: { actionRequired: true, stop: true, error: true },
});
beforeEach(() => { mocks.preferences.mockResolvedValue({ ok: true, json: async () => ({ success: true, preferences: prefs() }) }); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function mount(preferences = prefs(), availableProjects = projects) {
  mocks.preferences.mockResolvedValue({ ok: true, json: async () => ({ success: true, preferences }) });
  const listeners = new Set<(event: ServerEvent) => void>();
  const subscribe = (listener: (event: ServerEvent) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  let actions: ReturnType<typeof useOptionalSessionNotificationActions>;
  function Child() { const value = useOptionalSessionNotificationActions(); useEffect(() => { actions = value; }, [value]); return <div>Workspace</div>; }
  const onOpen = vi.fn();
  const view = render(<SessionNotificationsProvider projects={availableProjects} subscribe={subscribe} onOpen={onOpen}><Child /></SessionNotificationsProvider>);
  await act(async () => {});
  return { ...view, onOpen,
    update: async (value: NotificationPreferencesState) => { await act(async () => { actions!.updatePreferences(value); }); },
    emit: async (event: ServerEvent) => { await act(async () => { listeners.forEach(listener => listener(event)); }); },
  };
}
const completed = (sessionId: string, id: string): ServerEvent => ({ kind: 'session_completed', sessionId, notificationId: id });
const question = (status = 'pending'): ServerEvent => ({ kind: 'async_question', sessionId: 's2', questionMessage: { messageId: 'q1', status } });

test('old preferences keep both new visual channels disabled', async () => {
  const app = await mount();
  await app.emit(completed('s1', 'run1'));
  await app.emit(question());
  expect(screen.queryAllByRole('listitem')).toHaveLength(0);
});

test('distinct sessions stack with correct project names and replay is deduplicated', async () => {
  const app = await mount(prefs(true));
  await app.emit(completed('s1', 'run1'));
  await app.emit(completed('s1', 'run1'));
  await app.emit(completed('s2', 'run2'));
  await app.emit(question());
  await app.emit(question());
  expect(screen.getAllByRole('listitem')).toHaveLength(3);
  expect(screen.getAllByRole('listitem')[0].textContent).toContain('Project A');
  expect(screen.getAllByRole('listitem')[1].textContent).toContain('Project B');
  fireEvent.click(screen.getByRole('button', { name: 'Project B · Second conversation · finished' }));
  expect(app.onOpen).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's2', provider: 'claude' }));
});

test('two rapid runs of one session remain two notifications', async () => {
  const app = await mount(prefs(true));
  await app.emit(completed('s1', 'first-run'));
  await app.emit(completed('s1', 'next-run'));
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
});

test('historical completes and resolved questions are not treated as new notices', async () => {
  const app = await mount(prefs(true));
  await app.emit({ kind: 'complete', sessionId: 's1', success: true, seq: 10 });
  await app.emit(question('answered'));
  await app.emit({ kind: 'chat_subscribed', sessionId: 's1', pendingPermissions: [{ requestId: 'old' }] });
  expect(screen.queryAllByRole('listitem')).toHaveLength(0);
});

test('close does not navigate; each card expires ten seconds after arrival', async () => {
  vi.useFakeTimers();
  const app = await mount(prefs(true));
  await app.emit(completed('s1', 'run1'));
  fireEvent.click(screen.getByRole('button', { name: 'close' }));
  await act(async () => { vi.advanceTimersByTime(240); });
  expect(app.onOpen).not.toHaveBeenCalled();
  expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  await app.emit(completed('s2', 'run2'));
  await act(async () => { vi.advanceTimersByTime(9999); });
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  await act(async () => { vi.advanceTimersByTime(1); });
  expect(screen.getByRole('listitem').classList.contains('is-closing')).toBe(true);
  await act(async () => { vi.advanceTimersByTime(240); });
  expect(screen.queryAllByRole('listitem')).toHaveLength(0);
});

test('saved channel changes apply immediately and disabling clears visible cards', async () => {
  const app = await mount();
  await app.update(prefs(true));
  await app.emit(completed('s1', 'run1'));
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  await app.update(prefs(false));
  expect(screen.queryAllByRole('listitem')).toHaveLength(0);
});

test('unknown session ownership comes from authoritative metadata', async () => {
  mocks.details.mockResolvedValue({ ok: true, json: async () => ({ data: { sessionId: 'canonical', provider: 'codex', summary: 'Older conversation', project: projects[1] } }) });
  const app = await mount(prefs(true), [projects[0]]);
  await app.emit(completed('older', 'run-older'));
  const button = screen.getByRole('button', { name: 'Project B · Older conversation · finished' });
  fireEvent.click(button);
  expect(app.onOpen).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'canonical', projectName: 'Project B' }));
});

test('a globally announced question and its local provider event produce one card', async () => {
  const app = await mount(prefs(true));
  await app.emit({ kind: 'session_questioned', sessionId: 's2', notificationId: 'question:s2:q1' });
  await app.emit(question());
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
});

test('a live completion waits for the initial preferences instead of being lost', async () => {
  let finish!: (value: unknown) => void;
  mocks.preferences.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const listeners = new Set<(event: ServerEvent) => void>();
  const subscribe = (listener: (event: ServerEvent) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  render(<SessionNotificationsProvider projects={projects} subscribe={subscribe} onOpen={vi.fn()}>Workspace</SessionNotificationsProvider>);
  await act(async () => { listeners.forEach(listener => listener(completed('s1', 'early-run'))); });
  expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  await act(async () => { finish({ ok: true, json: async () => ({ success: true, preferences: prefs(true) }) }); });
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
});

test('an unnamed conversation uses the workspace title instead of exposing its identifier', async () => {
  const app = await mount(prefs(true), [{ ...projects[0], sessions: [{ id: 's1', summary: '' }] }]);
  await app.emit(completed('s1', 'unnamed-run'));
  const card = screen.getByRole('listitem');
  expect(card.textContent).toContain('New Session');
  expect(card.textContent).not.toContain('s1');
});
