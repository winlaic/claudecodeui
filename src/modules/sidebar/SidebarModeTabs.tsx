import { Activity, Archive } from 'lucide-react';
import { Button, SegmentedControl } from 'glisse';
import type { TFunction } from 'i18next';

import { Tooltip } from '@/shared/ui';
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
      <SegmentedControl
        aria-label={t('search.modeProjects')}
        size="sm"
        value={searchMode === 'projects' || searchMode === 'conversations' ? searchMode : null}
        onValueChange={value => onSearchModeChange(value as 'projects' | 'conversations')}
        items={primaryModes.map(({ mode, label }) => ({ value: mode, label }))}
        className="sidebar-mode-switch min-w-0 flex-1"
      />
      <div className="sidebar-mode-filters flex shrink-0 items-center gap-1.5">
        {filters.map(({ mode, label, icon: Icon }) => (
          <Tooltip key={mode} content={label} position="top">
            <Button
              type="button"
              size="lg"
              icon={<span className="relative flex"><Icon />{mode === 'running' && runningSessionsCount > 0 && (
                <span className="absolute -right-2 -top-2 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-emerald-500 px-0.5 text-[8px] font-semibold leading-none text-white ring-1 ring-background">
                  {runningBadgeText}
                </span>
              )}</span>}
              aria-label={label}
              title={label}
              aria-pressed={searchMode === mode}
              onClick={() => onSearchModeChange(mode)}
              tint={searchMode === mode ? 'var(--lg-fill)' : undefined}
              className="sidebar-glass-action shrink-0"
              style={{ borderRadius: '50%' }}
            />
          </Tooltip>
        ))}
      </div>
    </div>
  );
}
