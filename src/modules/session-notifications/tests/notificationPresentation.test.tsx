import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { SessionNotificationCard } from '@/modules/session-notifications/SessionNotificationCard';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key.split('.').pop(), i18n: { resolvedLanguage: 'en-US' } }) }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

test('the shared card displays the server timestamp with a full local time tooltip', () => {
  const createdAt = '2026-12-17T09:30:00.000Z';
  render(<SessionNotificationCard notice={{ id: '1', sessionId: 's', projectName: 'Project', sessionName: 'Session', event: 'finished', createdAt }} onOpen={vi.fn()} onDismiss={vi.fn()} />);
  const time = screen.getByRole('listitem').querySelector('time')!;
  expect(time.dateTime).toBe(createdAt);
  expect(time.textContent).toBe(new Date(createdAt).toLocaleString('en-US', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }));
  expect(time.title).toBe(new Date(createdAt).toLocaleString('en-US'));
});

test('missing or invalid legacy timestamps never display a fabricated time', () => {
  const view = render(<SessionNotificationCard notice={{ id: '1', sessionId: 's', projectName: 'Project', sessionName: 'Session', event: 'finished' }} onOpen={vi.fn()} onDismiss={vi.fn()} />);
  expect(view.container.querySelector('time')).toBeNull();
  view.rerender(<SessionNotificationCard notice={{ id: '1', sessionId: 's', projectName: 'Project', sessionName: 'Session', event: 'finished', createdAt: 'invalid' }} onOpen={vi.fn()} onDismiss={vi.fn()} />);
  expect(view.container.querySelector('time')).toBeNull();
});
