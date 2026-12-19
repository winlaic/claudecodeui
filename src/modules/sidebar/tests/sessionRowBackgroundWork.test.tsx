import assert from 'node:assert/strict';

import { render } from '@testing-library/react';
import React from 'react';
import { beforeEach, test, vi } from 'vitest';

import type { Project, SessionWithProvider, SidebarProjectListProps } from '@/shared/types';

/** Background and foreground work share halo breathing while only foreground work retains operation guards. */

const recordedOptionsProps: Record<string, unknown>[] = [];

vi.mock('@/shared/hooks/useProviderCapabilities', () => ({
  useSessionForkingProviders: () => new Set(),
}));

vi.mock('@/modules/sidebar/SessionOptions', () => ({
  default: (props: Record<string, unknown>) => {
    recordedOptionsProps.push(props);
    return null;
  },
}));

const { default: SidebarSessionItem } = await import('@/modules/sidebar/SidebarSessionItem');

const t = ((key: string) => key) as unknown as SidebarProjectListProps['t'];
const NOW = new Date('2026-08-21T10:00:00.000Z');
const noop = () => {};

const PROJECT = { projectId: 'project-1', name: 'project-1', displayName: 'project one', fullPath: '/tmp/project-1', sessions: [] } as unknown as Project;
// Touched a minute ago, so the green "recently active" dot would apply.
const SESSION = { id: 's1', summary: 'session one', lastActivity: '2026-08-21T09:59:00.000Z', __provider: 'claude' } as unknown as SessionWithProvider;

const renderRow = (state: { isProcessing: boolean; hasBackgroundWork: boolean }) => render(
  React.createElement(SidebarSessionItem, {
    project: PROJECT,
    session: SESSION,
    selectedSession: null,
    needsAttention: false,
    failed: false,
    currentTime: NOW,
    isEditing: false,
    renameDraft: '',
    onRenameDraftChange: noop,
    onStartEditingSession: noop,
    onCancelEditingSession: noop,
    onSaveEditingSession: noop,
    onProjectSelect: noop,
    onSessionSelect: noop,
    onArchiveSession: noop,
    onDeleteSession: noop,
    isSelecting: false,
    isChecked: false,
    onToggleSessionSelected: noop,
    t,
    ...state,
  }),
);

beforeEach(() => {
  recordedOptionsProps.length = 0;
});

test('recent activity alone stays neutral and background work uses a terminal label', () => {
  const idle = renderRow({ isProcessing: false, hasBackgroundWork: false });
  assert.ok(idle.container.querySelector('[data-session-status="neutral"][data-session-working="false"]'));
  idle.unmount();

  const { container } = renderRow({ isProcessing: false, hasBackgroundWork: true });

  assert.ok(container.querySelector('[data-session-status="neutral"][data-session-working="true"]'));
  assert.equal(container.querySelectorAll('.sidebar-session-spinner').length, 0);
  assert.equal(container.querySelectorAll('.sidebar-session-background').length, 1);
  assert.equal(container.querySelectorAll('[role="status"]:not(.sr-only)').length, 0);
  assert.equal(container.querySelectorAll('.animate-spin').length, 0);
  assert.equal(recordedOptionsProps.at(-1)?.isProcessing, false, 'the row is not locked the way a responding one is');
});

test('a response in flight shows its spinner and retains the foreground operation guard', () => {
  const { container } = renderRow({ isProcessing: true, hasBackgroundWork: false });

  assert.ok(container.querySelector('[data-session-status="neutral"][data-session-working="true"]'));
  assert.equal(container.querySelectorAll('.sidebar-session-spinner').length, 1);
  assert.equal(container.querySelectorAll('.animate-spin').length, 0);
  assert.equal(recordedOptionsProps[0].isProcessing, true);
});
