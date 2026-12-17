import { appPath } from '@/shared/utils';
import type { SessionNotificationNotice } from '@/shared/types';

/** Used by notification settings to reflect this browser's current permission without requesting it. */
export function getSystemNotificationPermission(): NotificationPermission | 'unsupported' {
  return typeof Notification === 'undefined' || !window.isSecureContext ? 'unsupported' : Notification.permission;
}

/** Used by settings on a direct user gesture; loading a page or receiving an event never requests permission. */
export async function requestSystemNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  const permission = getSystemNotificationPermission();
  return permission === 'default' ? Notification.requestPermission() : permission;
}

/** Used by this module's provider to deliver the same notice through the browser's native channel. */
export async function showSystemNotification(notice: SessionNotificationNotice, eventLabel: string, onOpen: () => void): Promise<() => void> {
  if (getSystemNotificationPermission() !== 'granted') return () => {};
  const name = Array.from(notice.sessionName);
  const body = `${name.length > 100 ? name.slice(0, 99).join('') + '…' : notice.sessionName}\n${eventLabel}`;
  const options: NotificationOptions = {
    // Completion tags match the existing push channel so it cannot duplicate a live notice.
    body, tag: `${notice.provider || 'assistant'}:${notice.sessionId}:${notice.event === 'finished' ? 'run.stopped' : 'permission.required'}`, silent: true, icon: appPath('/logo-128.png'),
    data: { sessionId: notice.sessionId, provider: notice.provider, sessionNotice: true, noticeId: notice.id },
  };
  // Service-worker notifications also work on Android, where the constructor is unavailable.
  const registration = 'serviceWorker' in navigator
    ? await navigator.serviceWorker.getRegistration(appPath('/')).catch(() => undefined) : undefined;
  if (registration) {
    await registration.showNotification(notice.projectName, options);
    return () => { void registration.getNotifications({ tag: options.tag }).then(items => items.filter(item => item.data?.noticeId === notice.id).forEach(item => item.close())); };
  }
  const notification = new Notification(notice.projectName, options);
  notification.onclick = () => { window.focus(); onOpen(); notification.close(); };
  return () => notification.close();
}
