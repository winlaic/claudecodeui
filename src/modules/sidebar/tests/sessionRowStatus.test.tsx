import { render } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import type { TFunction } from 'i18next';

import type { Project, SessionRowActions, SessionWithProvider } from '@/shared/types';
import SidebarSessionItem from '@/modules/sidebar/SidebarSessionItem';
import SidebarConversationItem from '@/modules/sidebar/SidebarConversationItem';
import { SidebarSessionAgent } from '@/modules/sidebar/SidebarSessionAgent';

const state = vi.hoisted(() => ({ compact: false, pending: new Set<string>(), options: [] as Record<string, unknown>[] }));
vi.mock('@/shared/context/SessionProtectionContext', () => ({ usePendingQuestionSessionIdSet: () => state.pending }));
vi.mock('@/shared/hooks/useProviderCapabilities', () => ({ useSessionForkingProviders: () => new Set() }));
vi.mock('@/modules/sidebar/hooks/useCompactSidebar', () => ({ useCompactSidebar: () => state.compact }));
vi.mock('@/modules/sidebar/SessionOptions', () => ({ default: (props: Record<string, unknown>) => { state.options.push(props); return null; } }));
const noop = () => {};
const t = ((key: string) => key) as unknown as TFunction;
const session: SessionWithProvider = { id: 'glow', summary: 'Glow', __provider: 'codex', lastActivity: '2026-12-16T09:59:00Z' };
const project = { projectId: 'project', displayName: 'Project', fullPath: '/project', sessions: [session] } as Project;
const now = new Date('2026-12-16T10:00:00Z');
const actions = (unread: boolean, working: boolean, background = false): SessionRowActions => ({ activeRename: null,
  activeSessions: new Set(working ? [session.id] : []), backgroundSessionIds: new Set(background ? [session.id] : []),
  attentionSessionIds: new Set(unread ? [session.id] : []), onRenameDraftChange: noop, onStartEditingSession: noop,
  onCancelEditingSession: noop, onSaveEditingSession: noop, onArchiveSession: noop, onDeleteSession: noop });
function row(kind: 'project' | 'conversation', unread: boolean, working: boolean, selected: boolean, background = false) {
  return kind === 'project' ? <SidebarSessionItem project={project} session={session} selectedSession={selected ? session : null}
    isProcessing={working && !background} hasBackgroundWork={background} needsAttention={unread} failed={false} currentTime={now}
    isEditing={false} renameDraft="" onRenameDraftChange={noop} onStartEditingSession={noop} onCancelEditingSession={noop}
    onSaveEditingSession={noop} onProjectSelect={noop} onSessionSelect={noop} onArchiveSession={noop} onDeleteSession={noop}
    isSelecting={false} isChecked={false} onToggleSessionSelected={noop} t={t} />
    : <SidebarConversationItem conversation={{ sessionId: session.id, sessionTitle: 'Glow', provider: 'codex', projectId: 'project',
      projectDisplayName: 'Project', lastActivity: session.lastActivity ?? null }} selectedSession={selected ? session : null}
      currentTime={now} sessionActions={actions(unread, working, background)} onConversationSelect={noop} t={t} />;
}
beforeEach(() => { state.pending.clear(); state.options.length = 0; });

test.each(['claude', 'codex', 'opencode', 'cursor'] as const)('keeps %s identity visible without a status animation', provider => {
  const view = render(<SidebarSessionAgent provider={provider} background={false} t={t} />);
  expect(view.container.textContent).toBe(({ claude: 'Claude', codex: 'Codex', opencode: 'OpenCode', cursor: 'Cursor' })[provider]);
  expect(view.container.querySelector('.sidebar-session-spinner')).toBeNull();
});

for (const pending of [false, true]) for (const unread of [false, true]) for (const working of [false, true]) {
  test(`pending=${pending}, unread=${unread}, working=${working} agree across both lists and selection states`, () => {
    if (pending) state.pending.add(session.id);
    const status = pending ? 'pending' : unread && !working ? 'completed' : 'neutral';
    for (const compact of [false, true]) for (const kind of ['project', 'conversation'] as const) {
      state.compact = compact;
      const view = render(row(kind, unread, working, false));
      const surface = view.container.querySelector<HTMLElement>('.sidebar-session-surface')!;
      expect(surface.dataset.sessionStatus).toBe(status);
      expect(surface.dataset.sessionWorking).toBe(String(working));
      expect(surface.dataset.sessionSelected).toBe('false');
      expect(surface.getAttribute('aria-current')).toBeNull();
      expect(view.container.querySelector('.animate-spin')).toBeNull();
      expect(view.container.querySelectorAll('.sidebar-session-spinner')).toHaveLength(working ? 1 : 0);
      expect(view.container.querySelector('[role="status"]:not(.sr-only)')).toBeNull();
      expect(surface.className).not.toContain('border-green');
      view.rerender(row(kind, unread, working, true));
      expect(view.container.querySelector('.sidebar-session-surface')).toBe(surface);
      expect(surface.dataset.sessionSelected).toBe('true');
      expect(surface.getAttribute('aria-current')).toBe('page');
      expect(surface.className).not.toContain('bg-primary/');
      expect(surface.dataset.sessionStatus).toBe(status);
      expect(surface.dataset.sessionWorking).toBe(String(working));
      view.unmount();
    }
  });
}

test('background tasks use a quiet terminal label while keeping foreground-only menu guards disabled', () => {
  for (const kind of ['project', 'conversation'] as const) {
    state.compact = false;
    const view = render(row(kind, false, true, false, true));
    expect(view.container.querySelector<HTMLElement>('.sidebar-session-surface')!.dataset.sessionWorking).toBe('true');
    expect(view.container.querySelector('.sidebar-session-spinner')).toBeNull();
    expect(view.container.querySelector('.sidebar-session-background')).not.toBeNull();
    expect(view.container.querySelector('.sidebar-session-meta')?.textContent).toContain('Codex');
    expect(state.options.at(-1)?.isProcessing).toBe(false);
    view.unmount();
  }
});

test('failed runs use the error indicator in both navigation lists', () => {
  for (const kind of ['project', 'conversation'] as const) {
    state.compact = false;
    const view = render(kind === 'project'
      ? <SidebarSessionItem project={project} session={session} selectedSession={null} isProcessing={false} hasBackgroundWork={false}
          needsAttention={true} failed onProjectSelect={noop} onSessionSelect={noop} currentTime={now} isEditing={false} renameDraft=""
          onRenameDraftChange={noop} onStartEditingSession={noop} onCancelEditingSession={noop} onSaveEditingSession={noop}
          onArchiveSession={noop} onDeleteSession={noop} isSelecting={false} isChecked={false} onToggleSessionSelected={noop} t={t} />
      : <SidebarConversationItem conversation={{ sessionId: session.id, sessionTitle: 'Glow', provider: 'codex', projectId: 'project', projectDisplayName: 'Project', lastActivity: null }}
          selectedSession={null} currentTime={now} sessionActions={{ ...actions(true, false), failedSessionIds: new Set([session.id]) }} onConversationSelect={noop} t={t} />);
    expect(view.container.querySelector<HTMLElement>('.sidebar-session-surface')?.dataset.sessionStatus).toBe('failed');
    view.unmount();
  }
});
