import assert from 'node:assert/strict';

import { fireEvent, render, screen } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { test } from 'vitest';

import type { SidebarSearchMode } from '@/shared/types';
import SidebarModeTabs from '@/modules/sidebar/SidebarModeTabs';

const LABELS: Record<string, string> = {
  'search.modeProjects': 'Projects',
  'search.modeConversations': 'Conversations',
  'search.runningTooltip': 'Running sessions',
  'search.archiveOnlyTooltip': 'Archive only',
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

test('the primary switch keeps both modes together and the session filters outside it', () => {
  renderTabs('projects');
  const project = screen.getByRole('radio', { name: 'Projects' });
  const conversation = screen.getByRole('radio', { name: 'Conversations' });
  const running = screen.getByRole('button', { name: 'Running sessions' });
  const archive = screen.getByRole('button', { name: 'Archive only' });

  assert.equal(project.parentElement, conversation.parentElement);
  assert.ok(!project.parentElement?.contains(running));
  assert.ok(!project.parentElement?.contains(archive));
  assert.equal(screen.getAllByRole('button').length, 2);
  assert.equal(project.getAttribute('aria-checked'), 'true');
  assert.equal(conversation.getAttribute('aria-checked'), 'false');
});

test('all four visible controls select their mode directly', () => {
  const changes = renderTabs('archived');
  for (const name of ['Projects', 'Conversations', 'Running sessions', 'Archive only']) {
    fireEvent.click(screen.getByRole(name === 'Projects' || name === 'Conversations' ? 'radio' : 'button', { name }));
  }
  assert.deepEqual(changes, ['projects', 'conversations', 'running', 'archived']);
  assert.equal(screen.getByRole('button', { name: 'Archive only' }).getAttribute('aria-pressed'), 'true');
  assert.equal(screen.getByRole('radio', { name: 'Projects' }).getAttribute('aria-checked'), 'false');
});

test('the running filter keeps its accessible name and caps its count badge', () => {
  renderTabs('running', 128);
  const running = screen.getByRole('button', { name: 'Running sessions' });
  assert.equal(running.getAttribute('aria-pressed'), 'true');
  assert.equal(running.textContent, '99+');
  assert.equal(screen.getAllByText('99+').length, 1);
});
