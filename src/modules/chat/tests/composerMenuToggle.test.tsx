import type { ReactElement } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import '@/modules/i18n';
import ComposerModelMenu from '@/modules/chat/composer/ComposerModelMenu';
import ComposerPermissionMenu from '@/modules/chat/composer/ComposerPermissionMenu';
import ComposerConversationModeMenu from '@/modules/chat/composer/ComposerConversationModeMenu';
import ComposerSendMenu from '@/modules/chat/composer/ComposerSendMenu';
import { ScheduleMessagePopover } from '@/modules/chat/composer/ScheduleMessagePopover';
import { BackgroundActivityMenu } from '@/modules/chat/composer/BackgroundActivityMenu';

vi.mock('@/modules/chat/hooks/useNativeBackgroundActivities', () => ({
  useNativeBackgroundActivities: () => ({ activities: [], refresh: vi.fn(), stop: vi.fn() }),
}));

const allMenus = [
  ['model', <ComposerModelMenu key="model" effort="high" effortOptions={[{ value: 'high' }]} onSelectEffort={() => {}}
    model="test" modelOptions={[]} onSelectModel={() => {}} modelsLoading={false} />],
  ['permission', <ComposerPermissionMenu key="permission" permissionMode="default" permissionModes={['default', 'plan']}
    providerLabel="Codex" onSelectPermissionMode={() => {}} />],
  ['conversation', <ComposerConversationModeMenu key="conversation" mode="default" onSelectMode={() => {}} disabled={false} />],
  ['send', <ComposerSendMenu key="send" state="responding" hasInput onSelect={() => {}} />],
  ['schedule', <ScheduleMessagePopover key="schedule" disabled={false} onSchedule={() => {}} />],
  ['background', <BackgroundActivityMenu key="background" context={{ sessionId: 'test', available: true, onRefresh: async () => {} }} />],
];
const menus = allMenus.filter(([name]) => ['send', 'schedule', 'background'].includes(String(name))) as [string, ReactElement][];

it.each(menus)('%s menu toggles closed after a second pointer click and dismisses outside', async (_name, menu) => {
  const view = render(menu);
  const trigger = view.container.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
  for (const expanded of ['true', 'false', 'true']) {
    fireEvent.pointerDown(trigger);
    fireEvent.mouseDown(trigger);
    fireEvent.click(trigger);
    if (expanded === 'false') await waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('false'));
    else expect(trigger.getAttribute('aria-expanded')).toBe(expanded);
  }
  fireEvent.pointerDown(document.body);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(trigger);
  fireEvent.keyDown(window, { key: 'Escape' });
  await waitFor(() => {
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
});
