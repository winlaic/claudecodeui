import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import SettingsRow from '@/modules/settings/SettingsRow';
import SettingsToggle from '@/modules/settings/SettingsToggle';
import { readUserPreference, subscribeToUserPreferences, writeUserPreference } from '@/shared/userSettings';

/** SessionSettingsTab uses this control for the existing server-backed Codex title preference. */
export function CodexAutomaticTitlesSetting() {
  const { t } = useTranslation('settings');
  // The shared store keeps the switch in sync with changes from other tabs and devices.
  const enabled = useSyncExternalStore(subscribeToUserPreferences, () => readUserPreference('codexAutoTitles', true));

  return (
    <SettingsRow label={t('sessionSettings.autoTitles')} description={t('sessionSettings.autoTitlesDescription')}>
      <SettingsToggle
        checked={enabled}
        onChange={value => writeUserPreference('codexAutoTitles', value)}
        ariaLabel={t('sessionSettings.autoTitles')}
      />
    </SettingsRow>
  );
}
