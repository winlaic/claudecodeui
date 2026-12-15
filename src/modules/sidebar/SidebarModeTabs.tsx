import { Activity, Archive } from 'lucide-react';
import type { TFunction } from 'i18next';

import { Tooltip } from '@/shared/ui';
import { cn } from '@/shared/utils';
import type { SidebarSearchMode } from '@/shared/types';

type SidebarModeTabsProps = {
  searchMode: SidebarSearchMode;
  onSearchModeChange: (mode: SidebarSearchMode) => void;
  runningSessionsCount: number;
  t: TFunction;
};

/** Used by SidebarHeader to keep the primary switch together beside the two session filters. */
export default function SidebarModeTabs({
  searchMode,
  onSearchModeChange,
  runningSessionsCount,
  t,
}: SidebarModeTabsProps) {
  const primaryModes = [
    { mode: 'projects', label: t('search.modeProjects') },
    { mode: 'conversations', label: t('search.modeConversations') },
  ] as const;
  const filters = [
    { mode: 'running', label: t('search.runningTooltip', 'Running sessions'), icon: Activity },
    { mode: 'archived', label: t('search.archiveOnlyTooltip', 'Archive only'), icon: Archive },
  ] as const;
  const runningBadgeText = runningSessionsCount > 99 ? '99+' : String(runningSessionsCount);

  return (
    <div className="flex min-w-0 items-center gap-2">
      {/* Keep the pair intact even at the sidebar's minimum width; labels may truncate. */}
      <div className="sidebar-mode-switch flex h-8 min-w-0 flex-1 items-stretch rounded-lg bg-muted/60 p-0.5">
        {primaryModes.map(({ mode, label }) => (
          <button
            key={mode}
            type="button"
            title={label}
            aria-pressed={searchMode === mode}
            onClick={() => onSearchModeChange(mode)}
            className={cn(
              'min-w-0 flex-1 rounded-md px-1.5 text-xs font-normal transition-colors',
              searchMode === mode
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <span className="block truncate">{label}</span>
          </button>
        ))}
      </div>
      <div className="sidebar-mode-filters flex shrink-0 items-center gap-1.5">
        {filters.map(({ mode, label, icon: Icon }) => (
          <Tooltip key={mode} content={label} position="top">
            <button
              type="button"
              aria-label={label}
              title={label}
              aria-pressed={searchMode === mode}
              onClick={() => onSearchModeChange(mode)}
              className={cn(
                'liquid-control sidebar-glass-action flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border/40 text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground',
                searchMode === mode && 'bg-primary/10 text-foreground ring-1 ring-primary/20',
                searchMode === mode && mode === 'running' && 'ring-emerald-500/30',
              )}
            >
              <Icon className={cn('h-4 w-4', mode === 'running' && runningSessionsCount > 0 && 'text-emerald-500')} />
              {mode === 'running' && runningSessionsCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-emerald-500 px-0.5 text-[8px] font-semibold leading-none text-white ring-1 ring-background">
                  {runningBadgeText}
                </span>
              )}
            </button>
          </Tooltip>
        ))}
      </div>
    </div>
  );
}
