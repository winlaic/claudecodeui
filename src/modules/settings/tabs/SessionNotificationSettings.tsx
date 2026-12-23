import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';

import { getSystemNotificationPermission, requestSystemNotificationPermission } from '@/modules/session-notifications';
import SettingsCard from '@/modules/settings/SettingsCard';
import SettingsRow from '@/modules/settings/SettingsRow';
import SettingsToggle from '@/modules/settings/SettingsToggle';
import { Button } from '@/shared/ui';
import type { NotificationPreferencesState } from '@/shared/types';

/** Used by NotificationsSettingsTab to configure live page cards and this browser's native notification permission. */
export default function SessionNotificationSettings({ preferences, onChange, isDesktop = false, push }: {
  preferences: NotificationPreferencesState; onChange: (preferences: NotificationPreferencesState) => void;
  isDesktop?: boolean;
  push?: { permission: NotificationPermission | 'unsupported'; subscribed: boolean; loading: boolean; error?: string | null; onEnable: () => void; onDisable: () => void };
}) {
  const { t } = useTranslation('settings');
  // Browser permissions are local to this device, independently of the user's saved channel choices.
  const [permission, setPermission] = useState(getSystemNotificationPermission);
  // Prevents concurrent permission requests while the browser's own prompt is open.
  const [requesting, setRequesting] = useState(false);
  useEffect(() => {
    const refresh = () => setPermission(getSystemNotificationPermission());
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);
  const enableSystem = async (enabled: boolean) => {
    if (!enabled) { onChange({ ...preferences, channels: { ...preferences.channels, browser: false, webPush: false } }); return; }
    setRequesting(true);
    try {
      const next = await requestSystemNotificationPermission();
      setPermission(next);
      if (next === 'granted') onChange({ ...preferences, channels: { ...preferences.channels, browser: true } });
    } catch { setPermission(getSystemNotificationPermission()); }
    finally { setRequesting(false); }
  };
  return <div className="space-y-3">
    <h4 className="font-medium text-foreground">{t('notifications.sessionCards.title')}</h4>
    <SettingsCard divided>
      <SettingsRow label={t('notifications.sessionCards.inApp')} description={t('notifications.sessionCards.inAppDescription')}>
        <SettingsToggle checked={preferences.channels.inApp} ariaLabel={t('notifications.sessionCards.inApp')}
          onChange={inApp => onChange({ ...preferences, channels: { ...preferences.channels, inApp } })} />
      </SettingsRow>
      <SettingsRow label={t('notifications.sessionCards.duration')} description={t('notifications.sessionCards.durationDescription')}>
        <div className="relative shrink-0">
        <select
          aria-label={t('notifications.sessionCards.duration')}
          value={preferences.inAppDurationSeconds}
          onChange={event => onChange({ ...preferences, inAppDurationSeconds: Number(event.target.value) as NotificationPreferencesState['inAppDurationSeconds'] })}
          className="h-9 w-auto appearance-none rounded-md border border-border bg-background pl-3 pr-9 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
        >
          {[5, 10, 30, 0].map(seconds => <option key={seconds} value={seconds}>{t(`notifications.sessionCards.durationOptions.${seconds}`)}</option>)}
        </select>
        <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        </div>
      </SettingsRow>
      {!isDesktop && <SettingsRow label={t('notifications.sessionCards.system')} description={t('notifications.sessionCards.systemDescription')}>
        <SettingsToggle checked={preferences.channels.browser === true} ariaLabel={t('notifications.sessionCards.system')}
          disabled={requesting || (permission === 'unsupported' && !preferences.channels.browser)}
          onChange={value => { void enableSystem(value); }} />
      </SettingsRow>}
      {!isDesktop && preferences.channels.browser && push && <SettingsRow label={t('notifications.sessionCards.background')} description={t('notifications.sessionCards.backgroundDescription')}>
        <SettingsToggle checked={preferences.channels.webPush && push.subscribed} ariaLabel={t('notifications.sessionCards.background')}
          disabled={push.loading || push.permission === 'unsupported'} onChange={value => value ? push.onEnable() : push.onDisable()} />
      </SettingsRow>}
    </SettingsCard>
    {permission === 'unsupported' && <p className="text-sm text-muted-foreground">{t('notifications.sessionCards.unsupported')}</p>}
    {permission === 'denied' && <p className="text-sm text-muted-foreground">{t('notifications.sessionCards.denied')}</p>}
    {push?.error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{t('notifications.sessionCards.backgroundFailed')} {push.error}</p>}
    {preferences.channels.browser && permission === 'default' && <Button type="button" variant="outline" size="sm"
      disabled={requesting} onClick={() => { void enableSystem(true); }}>{t('notifications.sessionCards.allow')}</Button>}
  </div>;
}
