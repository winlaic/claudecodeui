import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { readUserPreference, subscribeToUserPreferences, writeUserPreference } from '@/shared/userSettings';

/** Used by the settings and chat modules to expose the same persisted automatic-title preference without coupling their module initialization. */
export function CodexAutomaticTitlesSetting() {
  const { t } = useTranslation('chat');
  const enabled = useSyncExternalStore(subscribeToUserPreferences, () => readUserPreference('codexAutoTitles', true));
  return <label className="flex cursor-pointer items-start gap-2 text-sm">
    <input type="checkbox" checked={enabled} onChange={(event) => writeUserPreference('codexAutoTitles', event.target.checked)} className="mt-1" />
    <span>{t('sessionTools.autoTitles')}<span className="mt-1 block text-xs text-muted-foreground">{t('sessionTools.autoTitlesDescription')}</span></span>
  </label>;
}
