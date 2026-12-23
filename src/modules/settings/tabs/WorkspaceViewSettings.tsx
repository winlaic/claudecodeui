import { Switch } from 'glisse';
import { useTranslation } from 'react-i18next';

import { useOptionalPlugins } from '@/modules/plugins';
import { WORKSPACE_VIEWS } from '@/shared/constants';
import { useWorkspaceViewPreferences } from '@/shared/hooks/useWorkspaceViewPreferences';
import type { AppTab } from '@/shared/types';
import { getLocalizedPluginText } from '@/shared/utils';
import SettingsSection from '@/modules/settings/SettingsSection';
import SettingsCard from '@/modules/settings/SettingsCard';
import SettingsRow from '@/modules/settings/SettingsRow';

/** Appearance settings controls navigation visibility separately from installing or enabling a plugin. */
export default function WorkspaceViewSettings() {
  const { t, i18n } = useTranslation(['settings', 'common']);
  const plugins = useOptionalPlugins();
  const { hiddenViews, setViewVisible } = useWorkspaceViewPreferences();
  const views = [
    ...WORKSPACE_VIEWS.map(view => ({ id: view.id as AppTab, label: view.id === 'shell'
      ? t('appearanceSettings.workspaceViews.builtinTerminal') : t(view.labelKey, { ns: 'common' }) })),
    ...plugins.filter(plugin => plugin.enabled).map(plugin => ({ id: `plugin:${plugin.name}` as AppTab,
      label: t('appearanceSettings.workspaceViews.plugin', { name: getLocalizedPluginText(plugin, i18n).name }) })),
  ];
  return <SettingsSection title={t('appearanceSettings.workspaceViews.title')}
    description={t('appearanceSettings.workspaceViews.description')}>
    <SettingsCard divided>{views.map(view => <SettingsRow key={view.id} label={view.label}>
      <Switch aria-label={view.label} checked={!hiddenViews.includes(view.id)} disabled={view.id === 'chat'}
        onCheckedChange={visible => setViewVisible(view.id, visible)} />
    </SettingsRow>)}</SettingsCard>
  </SettingsSection>;
}
