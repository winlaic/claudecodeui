import type { TFunction } from 'i18next';

import { LiquidGlassSegmentedControl as SegmentedControl } from '@/shared/ui/LiquidGlass';
import type { SidebarSearchMode } from '@/shared/types';

type SidebarModeTabsProps = {
  searchMode: SidebarSearchMode;
  onSearchModeChange: (mode: SidebarSearchMode) => void;
  runningSessionsCount: number;
  t: TFunction;
};

/** SidebarHeader uses one mutually exclusive picker for its four list views. */
export default function SidebarModeTabs({
  searchMode,
  onSearchModeChange,
  runningSessionsCount,
  t,
}: SidebarModeTabsProps) {
  const modes = [
    { mode: 'projects', label: t('search.modeProjects') },
    { mode: 'conversations', label: t('search.modeConversations') },
    { mode: 'running', label: t('search.runningTooltip', 'Running') },
    { mode: 'archived', label: t('search.archiveOnlyTooltip', 'Archive') },
  ] as const;
  const runningBadgeText = runningSessionsCount > 99 ? '99+' : String(runningSessionsCount);

  return (
    <SegmentedControl
      aria-label={t('search.view', 'Sidebar view')}
      size="md"
      value={searchMode}
      onValueChange={value => onSearchModeChange(value as SidebarSearchMode)}
      items={modes.map(({ mode, label }) => ({ value: mode, label: <span className="relative" title={label}>
        {label}
        {mode === 'running' && runningSessionsCount > 0 && <span aria-hidden="true" data-glass-halo="off"
          className="absolute -right-2 -top-2 flex h-3 min-w-3 items-center justify-center rounded-full bg-emerald-500 px-0.5 text-[8px] font-semibold leading-none text-white ring-1 ring-background">
          {runningBadgeText}
        </span>}
      </span> }))}
      className="sidebar-mode-switch flex w-full min-w-0"
    />
  );
}
