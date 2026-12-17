import type { KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import type { QuickSettingsTab } from '@/shared/types';
import { getQuickSettingsTabId, getQuickSettingsTabPanelId } from '@/shared/utils';

type TabDefinition = {
  id: QuickSettingsTab;
  labelKey: string;
};

const TABS: TabDefinition[] = [
  { id: 'notifications', labelKey: 'notifications.center.title' },
  { id: 'settings', labelKey: 'quickSettings.tabs.settings' },
  { id: 'commands', labelKey: 'quickSettings.tabs.commands' },
];

type QuickSettingsTabsProps = {
  activeTab: QuickSettingsTab;
  onSelectTab: (tab: QuickSettingsTab) => void;
};

/** Rendered by QuickSettingsPanelView beside the controls to switch between Notifications, Settings and Commands. */
export default function QuickSettingsTabs({ activeTab, onSelectTab }: QuickSettingsTabsProps) {
  const { t } = useTranslation('settings');

  // Arrow keys move between tabs as a tablist expects; the active tab is the
  // only one in the tab order, so focus follows the selection.
  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const currentIndex = TABS.findIndex((tab) => tab.id === activeTab);
    let nextIndex: number;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % TABS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + TABS.length) % TABS.length;
    else return;

    event.preventDefault();
    const nextTab = TABS[nextIndex].id;
    onSelectTab(nextTab);
    document.getElementById(getQuickSettingsTabId(nextTab))?.focus();
  };

  return (
    <div role="tablist" aria-label={t('quickSettings.panelLabel')} className="flex min-w-0 flex-1 gap-1 rounded-xl bg-muted/45 p-1">
      {TABS.map(({ id, labelKey }) => {
        const isActive = id === activeTab;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            id={getQuickSettingsTabId(id)}
            aria-selected={isActive}
            // Only the active tab's panel is in the DOM.
            aria-controls={isActive ? getQuickSettingsTabPanelId(id) : undefined}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onSelectTab(id)}
            onKeyDown={handleKeyDown}
            className={`flex min-w-0 flex-auto items-center justify-center rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
              isActive
                ? 'bg-background/80 text-primary shadow-sm'
                : 'text-muted-foreground hover:bg-background/40 hover:text-foreground'
            }`}
          >
            {t(labelKey)}
          </button>
        );
      })}
    </div>
  );
}
