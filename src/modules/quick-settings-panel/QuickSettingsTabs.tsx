import { useTranslation } from 'react-i18next';

import { LiquidGlassSegmentedControl as SegmentedControl } from '@/shared/ui/LiquidGlass';
import type { QuickSettingsTab } from '@/shared/types';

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

  return (
    <SegmentedControl
      id="quick-settings-tabs"
      aria-label={t('quickSettings.panelLabel')}
      size="md"
      value={activeTab}
      onValueChange={value => onSelectTab(value as QuickSettingsTab)}
      items={TABS.map(({ id, labelKey }) => ({ value: id, label: t(labelKey) }))}
      className="quick-settings-tabs min-w-0 flex-1"
    />
  );
}
