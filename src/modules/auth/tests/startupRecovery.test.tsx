import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import '@/modules/i18n';
import { AuthProvider } from '@/modules/auth/context/AuthContext';
import ProtectedRoute from '@/modules/auth/ProtectedRoute';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function start() {
  localStorage.setItem('auth-token', 'session');
  localStorage.setItem('user-preferences', '{"userLanguage":"en"}');
  localStorage.setItem('chat-drafts', '{"topic":{"pendingText":true,"text":"do not lose this"}}');
  render(<AuthProvider><ProtectedRoute><p>Private workspace</p></ProtectedRoute></AuthProvider>);
}

it.each(['status', 'user'])('a temporary %s failure can be retried without logging out', async endpoint => {
  let down = true;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (down && url === '/api/auth/' + endpoint) return new Response('<html>bad gateway</html>', { status: 502 });
    if (url === '/api/auth/status') return Response.json({ needsSetup: false });
    if (url === '/api/auth/user') return Response.json({ user: { username: 'anna' } });
    if (url === '/api/user/onboarding-status') return Response.json({ hasCompletedOnboarding: true });
    return new Response(null, { status: 503 });
  }));
  start();
  const retry = await screen.findByRole('button', { name: 'Reconnect' });
  expect(screen.queryByText('Private workspace')).toBeNull();
  expect(screen.queryByLabelText('Password')).toBeNull();
  expect(localStorage.getItem('auth-token')).toBe('session');
  expect(localStorage.getItem('user-preferences')).toContain('userLanguage');
  expect(localStorage.getItem('chat-drafts')).toContain('do not lose this');
  down = false;
  if (endpoint === 'status') fireEvent(window, new Event('online'));
  else fireEvent.click(retry);
  expect(await screen.findByText('Private workspace')).toBeTruthy();
});

it('a server-confirmed expiry still clears private state and returns to the login form', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/auth/status'
    ? Response.json({ needsSetup: false })
    : new Response(null, { status: 401, headers: { 'X-Auth-Error': 'invalid-token' } })));
  start();
  expect(await screen.findByLabelText('Password')).toBeTruthy();
  expect(localStorage.getItem('auth-token')).toBeNull();
  expect(localStorage.getItem('chat-drafts')).toBeNull();
  expect(screen.queryByText('Private workspace')).toBeNull();
});
