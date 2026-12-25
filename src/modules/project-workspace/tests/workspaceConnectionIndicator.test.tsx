import assert from 'node:assert/strict';

import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import '@/modules/i18n';
import type { AppTab, Project } from '@/shared/types';

/**
 * Issue #582: a dropped chat socket changed nothing on screen, so the user kept
 * typing into a chat that could not reach the server. One persistent notice
 * now follows every view until recovery; the first handshake stays silent.
 * Uses the real WebSocketProvider and workspace notification component.
 */

// Hoisted to a constant so `user` keeps one identity across renders; a fresh
// object would rebuild `connect` and reconnect on every render.
const AUTH = { user: { id: 1 }, token: 'token', isLoading: false };

vi.mock('@/modules/auth', () => ({
  useAuth: () => AUTH,
}));

vi.mock('@/modules/plugins', () => ({
  usePlugins: () => ({ plugins: [] }),
  PluginIcon: () => null,
}));

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: ((error: unknown) => void) | null = null;

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  send() {}

  close() {
    this.readyState = FakeWebSocket.CLOSED;
  }

  serverOpens() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }

  serverDrops() {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.();
  }
}

const { WebSocketProvider } = await import('@/shared/context/WebSocketContext');
const { default: WorkspaceConnectionStatus } = await import('@/modules/project-workspace/WorkspaceConnectionStatus');
const { default: WorkspaceHeader } = await import('@/modules/project-workspace/WorkspaceHeader');

const PROJECT: Project = {
  projectId: 'project-1',
  path: '/repo',
  fullPath: '/repo',
  displayName: 'repo',
  isStarred: false,
  sessions: [],
  sessionMeta: { hasMore: false, total: 0 },
};

const header = (activeTab: AppTab) => (
  <WebSocketProvider>
    <WorkspaceConnectionStatus />
    <WorkspaceHeader
      activeTab={activeTab}
      setActiveTab={() => undefined}
      selectedProject={PROJECT}
      selectedSession={null}
      shouldShowTasksTab={false}
      shouldShowBrowserTab={false}
      onMenuClick={() => undefined}
      onRenameSession={async () => true}
    />
  </WebSocketProvider>
);

const latestSocket = () => FakeWebSocket.instances[FakeWebSocket.instances.length - 1] as FakeWebSocket;
const reconnectNotices = () => screen.queryAllByText('Reconnecting to server…');

beforeEach(() => {
  // jsdom has no text-range geometry; real browser tests cover the measured navigation tiers.
  const createRange = document.createRange.bind(document);
  vi.spyOn(document, 'createRange').mockImplementation(() => Object.assign(createRange(), { getBoundingClientRect: () => new DOMRect() }));
  vi.useFakeTimers();
  FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  Element.prototype.scrollIntoView = () => undefined;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('the initial handshake and a healthy socket stay silent', () => {
  render(header('chat'));
  assert.equal(reconnectNotices().length, 0);
  act(() => latestSocket().serverOpens());
  assert.equal(reconnectNotices().length, 0);
});

test('one persistent notice survives retries and tab changes, then clears on recovery', () => {
  const view = render(header('chat'));
  act(() => latestSocket().serverOpens());
  act(() => latestSocket().serverDrops());
  assert.equal(reconnectNotices().length, 1);
  const notice = reconnectNotices()[0];
  assert.equal(document.querySelectorAll('header .lucide-wifi-off').length, 0);
  assert.equal(document.querySelectorAll('.toast-channel .lucide-wifi-off').length, 1);
  for (let i = 0; i < 3; i++) {
    act(() => { vi.advanceTimersByTime(10000); });
    act(() => latestSocket().serverDrops());
    view.rerender(header('files'));
    assert.equal(reconnectNotices().length, 1);
    assert.equal(reconnectNotices()[0] === notice, true);
  }
  act(() => latestSocket().serverOpens());
  assert.equal(reconnectNotices().length, 0);
});

test('a failed initial connection also announces reconnection', () => {
  render(header('chat'));
  act(() => latestSocket().serverDrops());
  assert.equal(reconnectNotices().length, 1);
});
