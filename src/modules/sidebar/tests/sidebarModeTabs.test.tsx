import assert from 'node:assert/strict';

import { fireEvent, render, screen } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { test } from 'vitest';

import type { SidebarSearchMode } from '@/shared/types';
import SidebarModeTabs from '@/modules/sidebar/SidebarModeTabs';

const LABELS: Record<string, string> = {
  'search.modeProjects': 'Project',
  'search.modeConversations': 'Chat',
  'search.runningTooltip': 'Running',
  'search.archiveOnlyTooltip': 'Archive',
};

const t = ((key: string, fallback?: string) => LABELS[key] ?? fallback ?? key) as unknown as TFunction;

const renderTabs = (searchMode: SidebarSearchMode, runningSessionsCount = 0) => {
  const changes: SidebarSearchMode[] = [];
  render(
    <SidebarModeTabs
      searchMode={searchMode}
      onSearchModeChange={(mode) => changes.push(mode)}
      runningSessionsCount={runningSessionsCount}
      t={t}
    />,
  );
  return changes;
};

test('all four views share one segmented control with exactly one selected', () => {
  renderTabs('projects');
  const modes = screen.getAllByRole('radio');
  assert.equal(modes.length, 4);
  assert.ok(modes.every(mode => mode.parentElement === modes[0].parentElement));
  assert.equal(screen.queryAllByRole('button').length, 0);
  assert.deepEqual(modes.map(mode => mode.getAttribute('aria-checked')), ['true', 'false', 'false', 'false']);
});

test('all four visible controls select their mode directly', () => {
  const changes = renderTabs('archived');
  for (const name of ['Project', 'Chat', 'Running', 'Archive']) {
    fireEvent.click(screen.getByRole('radio', { name }));
  }
  assert.deepEqual(changes, ['projects', 'conversations', 'running', 'archived']);
  assert.equal(screen.getByRole('radio', { name: 'Archive' }).getAttribute('aria-checked'), 'true');
  assert.equal(screen.getByRole('radio', { name: 'Project' }).getAttribute('aria-checked'), 'false');
});

test('the running filter keeps its accessible name and caps its count badge', () => {
  renderTabs('running', 128);
  const running = screen.getByRole('radio', { name: 'Running' });
  assert.equal(running.getAttribute('aria-checked'), 'true');
  assert.equal(running.textContent, 'Running99+');
});
