import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps, ReactElement } from 'react';
import type { TFunction } from 'i18next';
import { afterEach, expect, test, vi } from 'vitest';
import { SidebarProvider } from 'glisse';

import SidebarHeader from '@/modules/sidebar/SidebarHeader';

const t = ((key: string, fallback?: string) => ({
  'actions.settings': 'Settings', 'tooltips.refresh': 'Refresh', 'tooltips.hideSidebar': 'Collapse',
  'tooltips.createProject': 'Create project', 'projects.searchPlaceholder': 'Search projects',
  'tooltips.clearSearch': 'Clear search', 'search.modeProjects': 'Projects', 'search.modeConversations': 'Conversations',
} as Record<string, string>)[key] ?? fallback ?? key) as unknown as TFunction;
const props = (extra: Partial<ComponentProps<typeof SidebarHeader>> = {}): ComponentProps<typeof SidebarHeader> => ({
  isPWA: false, isMobile: false, isLoading: false, projectsCount: 1, runningSessionsCount: 0, archivedSessionsCount: 0,
  isArchivedSessionsLoading: false, searchFilter: '', onSearchFilterChange: vi.fn(), onClearSearchFilter: vi.fn(),
  searchMode: 'projects', onSearchModeChange: vi.fn(), onRefresh: vi.fn(), isRefreshing: false,
  onCreateProject: vi.fn(), onShowSettings: vi.fn(), onCollapseSidebar: vi.fn(), t, ...extra,
});
afterEach(cleanup);
const renderHeader = (element: ReactElement) => render(element, { wrapper: ({ children }) => <SidebarProvider>{children}</SidebarProvider> });

test('the top actions are refresh, settings and collapse, with creation next to search', () => {
  const callbacks = props(); renderHeader(<SidebarHeader {...callbacks} />);
  const buttons = screen.getAllByRole('button');
  expect(buttons.slice(0, 3).map(button => button.getAttribute('aria-label'))).toEqual(['Refresh', 'Settings', 'Collapse']);
  fireEvent.click(screen.getByRole('button', { name: 'Settings' })); expect(callbacks.onShowSettings).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Create project' })); expect(callbacks.onCreateProject).toHaveBeenCalledTimes(1);
  const input = screen.getByPlaceholderText('Search projects');
  expect(screen.getByRole('button', { name: 'Create project' }).parentElement).toBe(input.closest('.lg-input')?.parentElement?.parentElement);
  expect(screen.getAllByPlaceholderText('Search projects')).toHaveLength(1);
});

test('the first project can be created with an empty or loading project list', () => {
  const callbacks = props({ projectsCount: 0 }); const view = renderHeader(<SidebarHeader {...callbacks} />);
  fireEvent.click(screen.getByRole('button', { name: 'Create project' })); expect(callbacks.onCreateProject).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Projects' })).toBeNull();
  view.rerender(<SidebarHeader {...callbacks} isLoading />);
  expect(screen.getByRole('button', { name: 'Create project' }).hasAttribute('disabled')).toBe(false);
  expect(screen.getByPlaceholderText('Search projects').hasAttribute('disabled')).toBe(true);
});

test('the search row keeps typing and clearing wired to the existing search state', () => {
  const callbacks = props({ searchFilter: 'needle' }); renderHeader(<SidebarHeader {...callbacks} />);
  fireEvent.change(screen.getByPlaceholderText('Search projects'), { target: { value: 'updated' } });
  expect(callbacks.onSearchFilterChange).toHaveBeenCalledWith('updated');
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' })); expect(callbacks.onClearSearchFilter).toHaveBeenCalledTimes(1);
});
