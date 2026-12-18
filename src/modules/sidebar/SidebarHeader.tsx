import { FolderPlus, RefreshCw, Search, Settings, X, PanelLeftClose } from 'lucide-react';
import type { TFunction } from 'i18next';

import { Button, Input } from '@/shared/ui';
import { CLOUDCLI_WORDMARK_FONT_FAMILY } from '@/shared/constants';
import { cn, IS_PLATFORM } from '@/shared/utils';
import type { SidebarSearchMode } from '@/shared/types';
import SidebarModeTabs from '@/modules/sidebar/SidebarModeTabs';

const modKey = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
const HEADER_ACTION_CLASS = 'sidebar-glass-action h-8 w-8 rounded-lg p-0 text-muted-foreground hover:bg-accent/80 hover:text-foreground md:h-7 md:w-7';

type SidebarHeaderProps = {
  isPWA: boolean;
  isMobile: boolean;
  isLoading: boolean;
  projectsCount: number;
  runningSessionsCount: number;
  archivedSessionsCount: number;
  isArchivedSessionsLoading: boolean;
  searchFilter: string;
  onSearchFilterChange: (value: string) => void;
  onClearSearchFilter: () => void;
  searchMode: SidebarSearchMode;
  onSearchModeChange: (mode: SidebarSearchMode) => void;
  onRefresh: () => void;
  isRefreshing: boolean;
  onCreateProject: () => void;
  onShowSettings: () => void;
  onCollapseSidebar: () => void;
  t: TFunction;
};

/** Keep the wordmark mounted while search and workspace activity update the header. */
function LogoBlock({ t }: { t: TFunction }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <div className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-primary/90 shadow-sm">
        <svg className="h-3.5 w-3.5 text-primary-foreground" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      </div>
      <h1 className="truncate text-sm font-bold tracking-tight text-foreground" style={{ fontFamily: CLOUDCLI_WORDMARK_FONT_FAMILY }}>
        {t('app.title')}
      </h1>
    </div>
  );
}

/** SidebarContent uses one responsive header for settings, search, creation and list filters. */
export default function SidebarHeader({
  isPWA, isMobile, isLoading, projectsCount, runningSessionsCount, archivedSessionsCount, isArchivedSessionsLoading,
  searchFilter, onSearchFilterChange, onClearSearchFilter, searchMode, onSearchModeChange, onRefresh, isRefreshing,
  onCreateProject, onShowSettings, onCollapseSidebar, t,
}: SidebarHeaderProps) {
  const showSearchTools = (projectsCount > 0 || runningSessionsCount > 0 || archivedSessionsCount > 0 || isArchivedSessionsLoading) && !isLoading;
  const searchPlaceholder = searchMode === 'conversations'
    ? t('search.conversationsPlaceholder')
    : searchMode === 'archived'
      ? t('search.archivedPlaceholder', 'Search archived sessions...')
      : searchMode === 'running'
        ? t('search.runningPlaceholder', 'Search running sessions...')
        : t('projects.searchPlaceholder');

  return (
    <div className="flex-shrink-0">
      <div className={cn('px-3 pb-2', isPWA && isMobile ? 'pt-4 md:pt-3' : 'pt-3')}>
        <div className="flex items-center justify-between gap-2">
          {IS_PLATFORM ? (
            <a href="https://cloudcli.ai/dashboard" className="flex min-w-0 items-center gap-2.5 transition-opacity hover:opacity-80 active:opacity-70" title={t('tooltips.viewEnvironments')}>
              <LogoBlock t={t} />
            </a>
          ) : <LogoBlock t={t} />}
          <div className="flex flex-shrink-0 items-center gap-1">
            <Button type="button" variant="ghost" size="icon" className={HEADER_ACTION_CLASS} onClick={onRefresh} disabled={isRefreshing}
              title={t('tooltips.refresh')} aria-label={t('tooltips.refresh')}>
              <RefreshCw className={cn('size-4 md:size-3.5', isRefreshing && 'animate-spin')} />
            </Button>
            <Button type="button" variant="ghost" size="icon" className={HEADER_ACTION_CLASS} onClick={onShowSettings}
              title={t('actions.settings')} aria-label={t('actions.settings')}>
              <Settings className="size-4 md:size-3.5" />
            </Button>
            <Button type="button" variant="ghost" size="icon" className={cn(HEADER_ACTION_CLASS, 'hidden md:inline-flex')} onClick={onCollapseSidebar}
              title={t('tooltips.hideSidebar')} aria-label={t('tooltips.hideSidebar')}>
              <PanelLeftClose className="size-3.5" />
            </Button>
          </div>
        </div>
        <div className="mt-2.5 space-y-2">
          {showSearchTools && <SidebarModeTabs searchMode={searchMode} onSearchModeChange={onSearchModeChange}
            runningSessionsCount={runningSessionsCount} t={t} />}
          {/* Keep creation reachable before the first project exists; only filters depend on list availability. */}
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground/50 md:size-3.5" />
              <Input type="text" placeholder={searchPlaceholder} value={searchFilter} disabled={isLoading}
                onChange={event => onSearchFilterChange(event.target.value)}
                className="nav-search-input h-10 rounded-xl border-0 pl-10 pr-9 text-sm transition-all duration-200 placeholder:text-muted-foreground/40 focus-visible:ring-0 focus-visible:ring-offset-0 md:h-9 md:pl-9 md:pr-14" />
              {searchFilter ? (
                <button type="button" onClick={onClearSearchFilter} aria-label={t('tooltips.clearSearch')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-accent md:p-0.5">
                  <X className="size-3.5 md:size-3" />
                </button>
              ) : (
                <kbd aria-hidden title={t('tooltips.openCommandPalette')}
                  className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 items-center gap-0.5 rounded border border-border/60 bg-muted/40 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground md:inline-flex">
                  {modKey}<span>K</span>
                </kbd>
              )}
            </div>
            <Button type="button" size="icon" onClick={onCreateProject} title={t('tooltips.createProject')} aria-label={t('tooltips.createProject')}
              className="sidebar-glass-action h-10 w-10 flex-shrink-0 rounded-xl p-0 shadow-sm md:h-9 md:w-9">
              <FolderPlus className="size-4" />
            </Button>
          </div>
        </div>
      </div>
      <div className="nav-divider" />
    </div>
  );
}
