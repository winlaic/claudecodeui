import { useTranslation } from 'react-i18next';

import SettingsCard from '@/modules/settings/SettingsCard';
import SettingsSection from '@/modules/settings/SettingsSection';
import { CodexAutomaticTitlesSetting } from '@/modules/settings/tabs/session-settings/CodexAutomaticTitlesSetting';

/** Settings renders this top-level tab for conversation behavior preferences. */
export default function SessionSettingsTab() {
  const { t } = useTranslation('settings');

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h3 className="text-lg font-medium text-foreground">{t('sessionSettings.title')}</h3>
        <p className="text-sm text-muted-foreground">{t('sessionSettings.description')}</p>
      </div>
      <SettingsSection title="Codex">
        <SettingsCard><CodexAutomaticTitlesSetting /></SettingsCard>
      </SettingsSection>
    </div>
  );
}
