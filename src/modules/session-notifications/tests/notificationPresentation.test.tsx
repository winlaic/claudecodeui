import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { SessionNotificationCard } from '@/modules/session-notifications/SessionNotificationCard';
import { useNotificationStackMotion } from '@/modules/session-notifications/hooks/useNotificationStackMotion';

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

test('prepending moves existing wrappers smoothly, keeps stable nodes and leaves their glass card untouched', () => {
  const positions = new Map([['old', 0]]);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return { top: this.dataset.notificationId ? positions.get(this.dataset.notificationId)! : 0 } as DOMRect;
  });
  const cancel = vi.fn();
  const animate = vi.fn(() => ({ cancel }));
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
  function Stack({ ids }: { ids: string[] }) {
    const ref = useNotificationStackMotion();
    return <div ref={ref}>{ids.map(id => <div key={id} data-notification-id={id}><article>{id}</article></div>)}</div>;
  }
  const view = render(<Stack ids={['old']} />);
  const old = view.container.querySelector('[data-notification-id="old"]');
  expect(animate).not.toHaveBeenCalled();
  positions.set('new', 0); positions.set('old', 110);
  act(() => view.rerender(<Stack ids={['new', 'old']} />));
  expect(view.container.querySelector('[data-notification-id="old"]')).toBe(old);
  expect(animate).toHaveBeenCalledWith([{ transform: 'translateY(-110px)', opacity: 1 }, { transform: 'translateY(0)', opacity: 1 }], expect.objectContaining({ duration: 300 }));
  expect(animate.mock.contexts.every(node => node instanceof HTMLElement && node.hasAttribute('data-notification-id'))).toBe(true);
  const count = animate.mock.calls.length;
  view.rerender(<Stack ids={['new', 'old']} />);
  expect(animate).toHaveBeenCalledTimes(count);
  view.unmount(); expect(cancel).toHaveBeenCalled();
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
});
