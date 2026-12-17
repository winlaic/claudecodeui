import { render } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import type { TFunction } from 'i18next';

import type { Project, SessionRowActions, SessionWithProvider } from '@/shared/types';
import SidebarSessionItem from '@/modules/sidebar/SidebarSessionItem';
import SidebarConversationItem from '@/modules/sidebar/SidebarConversationItem';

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
    isProcessing={working && !background} hasBackgroundWork={background} needsAttention={unread} currentTime={now}
    isEditing={false} renameDraft="" onRenameDraftChange={noop} onStartEditingSession={noop} onCancelEditingSession={noop}
    onSaveEditingSession={noop} onProjectSelect={noop} onSessionSelect={noop} onArchiveSession={noop} onDeleteSession={noop}
    isSelecting={false} isChecked={false} onToggleSessionSelected={noop} t={t} />
    : <SidebarConversationItem conversation={{ sessionId: session.id, sessionTitle: 'Glow', provider: 'codex', projectId: 'project',
      projectDisplayName: 'Project', lastActivity: session.lastActivity ?? null }} selectedSession={selected ? session : null}
      currentTime={now} sessionActions={actions(unread, working, background)} onConversationSelect={noop} t={t} />;
}
beforeEach(() => { state.pending.clear(); state.options.length = 0; });

for (const pending of [false, true]) for (const unread of [false, true]) for (const working of [false, true]) {
  test(`pending=${pending}, unread=${unread}, working=${working} agree across both lists and selection states`, () => {
    if (pending) state.pending.add(session.id);
    const tone = pending ? 'orange' : working || unread ? 'green' : 'neutral';
    for (const compact of [false, true]) for (const kind of ['project', 'conversation'] as const) {
      state.compact = compact;
      const view = render(row(kind, unread, working, false));
      const surface = view.container.querySelector<HTMLElement>('.sidebar-session-surface')!;
      expect(surface.dataset.sessionTone).toBe(tone);
      expect(surface.dataset.sessionWorking).toBe(String(working));
      expect(surface.dataset.sessionSelected).toBe('false');
      expect(surface.getAttribute('aria-current')).toBeNull();
      expect(view.container.querySelector('.animate-spin')).toBeNull();
      expect(view.container.querySelector('[role="status"]:not(.sr-only)')).toBeNull();
      expect(surface.className).not.toContain('border-green');
      view.rerender(row(kind, unread, working, true));
      expect(view.container.querySelector('.sidebar-session-surface')).toBe(surface);
      expect(surface.dataset.sessionSelected).toBe('true');
      expect(surface.getAttribute('aria-current')).toBe('page');
      expect(surface.className).not.toContain('bg-primary/');
      expect(surface.dataset.sessionTone).toBe(tone);
      expect(surface.dataset.sessionWorking).toBe(String(working));
      view.unmount();
    }
  });
}

test('background tasks breathe while keeping foreground-only menu guards disabled', () => {
  for (const kind of ['project', 'conversation'] as const) {
    state.compact = false;
    const view = render(row(kind, false, true, false, true));
    expect(view.container.querySelector<HTMLElement>('.sidebar-session-surface')!.dataset.sessionWorking).toBe('true');
    expect(state.options.at(-1)?.isProcessing).toBe(false);
    view.unmount();
  }
});
