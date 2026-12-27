import { Button, SearchField, SidebarHeader as GlisseSidebarHeader, SidebarTrigger, useSidebar } from 'glisse';
import { FolderPlus, RefreshCw, Search, Settings, X } from 'lucide-react';
import { memo } from 'react';
import type { TFunction } from 'i18next';

import { CLOUDCLI_WORDMARK_FONT_FAMILY } from '@/shared/constants';
import { cn, IS_PLATFORM } from '@/shared/utils';
import type { SidebarSearchMode } from '@/shared/types';
import SidebarModeTabs from '@/modules/sidebar/SidebarModeTabs';

const modKey = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
const HEADER_ACTION_CLASS = 'sidebar-glass-action shrink-0';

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
      <div data-glass-halo="off" className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-primary/90 shadow-sm">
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
function SidebarHeader({
  isPWA, isMobile, isLoading, projectsCount, runningSessionsCount, archivedSessionsCount, isArchivedSessionsLoading,
  searchFilter, onSearchFilterChange, onClearSearchFilter, searchMode, onSearchModeChange, onRefresh, isRefreshing,
  onCreateProject, onShowSettings, onCollapseSidebar, t,
}: SidebarHeaderProps) {
  const { open } = useSidebar();
  const showSearchTools = (projectsCount > 0 || runningSessionsCount > 0 || archivedSessionsCount > 0 || isArchivedSessionsLoading) && !isLoading;
  const searchPlaceholder = searchMode === 'conversations'
    ? t('search.conversationsPlaceholder')
    : searchMode === 'archived'
      ? t('search.archivedPlaceholder', 'Search archived sessions...')
      : searchMode === 'running'
        ? t('search.runningPlaceholder', 'Search running sessions...')
        : t('projects.searchPlaceholder');

  return (
    <GlisseSidebarHeader style={{ padding: 0, gap: 0 }}>
      <div className={cn('sidebar-header-layout px-3 pb-2', isPWA && isMobile ? 'pt-4 md:pt-3' : 'pt-3')}>
        <div className="flex items-center justify-between gap-2">
          {IS_PLATFORM ? (
            <a href="https://cloudcli.ai/dashboard" className="flex min-w-0 items-center gap-2.5 transition-opacity hover:opacity-80 active:opacity-70" title={t('tooltips.viewEnvironments')}>
              <LogoBlock t={t} />
            </a>
          ) : <LogoBlock t={t} />}
          <div className="sidebar-header-actions flex flex-shrink-0 items-center gap-2">
            <Button type="button" size="lg" icon={<RefreshCw />} loading={isRefreshing}
              className={HEADER_ACTION_CLASS} style={{ borderRadius: '50%' }} onClick={onRefresh}
              title={t('tooltips.refresh')} aria-label={t('tooltips.refresh')}>
            </Button>
            <Button type="button" size="lg" icon={<Settings />} className={HEADER_ACTION_CLASS}
              style={{ borderRadius: '50%' }} onClick={onShowSettings}
              title={t('actions.settings')} aria-label={t('actions.settings')}>
            </Button>
            {!isMobile && <SidebarTrigger size="lg" className={HEADER_ACTION_CLASS}
              onClick={() => { if (open) onCollapseSidebar(); }}
              title={t(open ? 'tooltips.hideSidebar' : 'common:versionUpdate.ariaLabels.showSidebar')}
              aria-label={t(open ? 'tooltips.hideSidebar' : 'common:versionUpdate.ariaLabels.showSidebar')} />}
          </div>
        </div>
        <div className="sidebar-header-tools">
          {showSearchTools && <SidebarModeTabs searchMode={searchMode} onSearchModeChange={onSearchModeChange}
            runningSessionsCount={runningSessionsCount} t={t} />}
          {/* Keep creation reachable before the first project exists; only filters depend on list availability. */}
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <SearchField aria-label={searchPlaceholder} placeholder={searchPlaceholder} value={searchFilter} disabled={isLoading}
                clearable={false} icon={<Search />}
                onValueChange={value => value ? onSearchFilterChange(value) : onClearSearchFilter()}
                trailing={searchFilter ? (
                  <Button type="button" size="sm" icon={<X />} aria-label={t('tooltips.clearSearch')}
                    onClick={onClearSearchFilter} />
                ) : (
                  <kbd aria-hidden title={t('tooltips.openCommandPalette')} className="font-mono text-[10px] text-muted-foreground">
                    {modKey} K
                  </kbd>
                )}
                className="min-w-0 flex-1" />
            </div>
            <Button type="button" size="lg" variant="filled" icon={<FolderPlus />} onClick={onCreateProject}
              title={t('tooltips.createProject')} aria-label={t('tooltips.createProject')}
              className="sidebar-glass-action shrink-0" style={{ borderRadius: '50%' }}>
            </Button>
          </div>
        </div>
      </div>
    </GlisseSidebarHeader>
  );
}

export default memo(SidebarHeader);
