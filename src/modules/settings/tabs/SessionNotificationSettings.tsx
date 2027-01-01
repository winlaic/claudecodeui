import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from 'glisse';

import { getSystemNotificationPermission, requestSystemNotificationPermission } from '@/modules/session-notifications';
import SettingsCard from '@/modules/settings/SettingsCard';
import SettingsRow from '@/modules/settings/SettingsRow';
import SettingsToggle from '@/modules/settings/SettingsToggle';
import { FailureNotice } from '@/shared/ui/FailureNotice';
import type { NotificationPreferencesState, WebPushFailure } from '@/shared/types';

/** Used by NotificationsSettingsTab to configure live page cards and this browser's native notification permission. */
export default function SessionNotificationSettings({ preferences, onChange, isDesktop = false, push }: {
  preferences: NotificationPreferencesState; onChange: (preferences: NotificationPreferencesState) => void;
  isDesktop?: boolean;
  push?: { permission: NotificationPermission | 'unsupported'; subscribed: boolean; loading: boolean; error?: WebPushFailure | null; onEnable: () => void; onDisable: () => void };
}) {
  const { t } = useTranslation('settings');
  // Browser permissions are local to this device, independently of the user's saved channel choices.
  const [permission, setPermission] = useState(getSystemNotificationPermission);
  // Prevents concurrent permission requests while the browser's own prompt is open.
  const [requesting, setRequesting] = useState(false);
  // A rejected permission promise is retryable. A denied permission instead needs a browser settings change.
  const [permissionError, setPermissionError] = useState<unknown>(null);
  useEffect(() => {
    const refresh = () => setPermission(getSystemNotificationPermission());
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);
  const enableSystem = async (enabled: boolean) => {
    setPermissionError(null);
    if (!enabled) { onChange({ ...preferences, channels: { ...preferences.channels, browser: false, webPush: false } }); return; }
    setRequesting(true);
    try {
      const next = await requestSystemNotificationPermission();
      setPermission(next);
      if (next === 'granted') onChange({ ...preferences, channels: { ...preferences.channels, browser: true } });
    } catch (error) {
      setPermission(getSystemNotificationPermission());
      setPermissionError(error);
    }
    finally { setRequesting(false); }
  };
  const blocked = permission === 'denied' || push?.permission === 'denied';
  const browserEnabled = !isDesktop && preferences.channels.browser;
  const canUsePush = permission === 'granted' && !blocked && push?.permission !== 'unsupported';
  return <div className="space-y-3">
    <h4 className="font-medium text-foreground">{t('notifications.sessionCards.title')}</h4>
    <SettingsCard divided>
      <SettingsRow label={t('notifications.sessionCards.autoExpand', 'Automatically expand notifications')}
        description={t('notifications.sessionCards.autoExpandDescription', 'Start with notifications expanded on each page load. Empty lists stay invisible.')}>
        <SettingsToggle checked={preferences.autoExpand !== false} ariaLabel={t('notifications.sessionCards.autoExpand', 'Automatically expand notifications')}
          onChange={autoExpand => onChange({ ...preferences, autoExpand })} />
      </SettingsRow>
      {!isDesktop && <SettingsRow label={t('notifications.sessionCards.system')} description={t('notifications.sessionCards.systemDescription')}>
        <SettingsToggle checked={preferences.channels.browser === true} ariaLabel={t('notifications.sessionCards.system')}
          disabled={requesting || push?.loading || ((blocked || permission === 'unsupported') && !preferences.channels.browser)}
          onChange={value => { void enableSystem(value); }} />
      </SettingsRow>}
      {browserEnabled && push && <SettingsRow label={t('notifications.sessionCards.background')} description={t('notifications.sessionCards.backgroundDescription')}>
        <SettingsToggle checked={preferences.channels.webPush && push.subscribed} ariaLabel={t('notifications.sessionCards.background')}
          disabled={push.loading || !canUsePush} onChange={value => value ? push.onEnable() : push.onDisable()} />
      </SettingsRow>}
    </SettingsCard>
    {!isDesktop && permission === 'unsupported' && <p className="text-sm text-muted-foreground">{t('notifications.sessionCards.unsupported')}</p>}
    {!isDesktop && blocked && <p className="text-sm text-muted-foreground">{t('notifications.sessionCards.denied')}</p>}
    {browserEnabled && permission === 'granted' && push?.permission === 'unsupported' && (
      <p className="text-sm text-muted-foreground">{t('notifications.sessionCards.backgroundUnavailable')}</p>
    )}
    {!isDesktop && !blocked && permission !== 'unsupported' && Boolean(permissionError) && (
      <FailureNotice compact title={t('notifications.sessionCards.permissionFailed')} details={permissionError}
        onRetry={() => { void enableSystem(true); }} />
    )}
    {browserEnabled && canUsePush && push?.error && (
      <FailureNotice compact title={t(push.error.action === 'disable' ? 'notifications.sessionCards.disableFailed' : 'notifications.sessionCards.backgroundFailed')}
        details={push.error.details} onRetry={push.loading ? undefined : push.error.action === 'disable' ? push.onDisable : push.onEnable} />
    )}
    {browserEnabled && permission === 'default' && !blocked && !permissionError && <Button type="button" size="md"
      disabled={requesting} onClick={() => { void enableSystem(true); }}>{t('notifications.sessionCards.allow')}</Button>}
  </div>;
}
