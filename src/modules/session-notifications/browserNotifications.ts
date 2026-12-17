import { appPath } from '@/shared/utils';
import type { SessionNotificationNotice } from '@/shared/types';

/** Used by notification settings to read this browser's permission without requesting it. */
export function getSystemNotificationPermission(): NotificationPermission | 'unsupported' {
  return typeof Notification === 'undefined' || !window.isSecureContext ? 'unsupported' : Notification.permission;
}

/** Settings calls this only on a direct user gesture; receiving an event never asks for permission. */
export async function requestSystemNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  const permission = getSystemNotificationPermission();
  return permission === 'default' ? Notification.requestPermission() : permission;
}

/** The provider persists localized event labels in its deployment worker, so background push uses the page's chosen language too. */
export async function syncSystemNotificationLabels(labels: Record<SessionNotificationNotice['event'], string>): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.ready;
  registration.active?.postMessage({ type: 'notification:configure', labels });
}

function sendToWorker(worker: ServiceWorker, payload: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    // A deployment may still have an older worker during an update. Bound the
    // acknowledgement wait rather than leaving native cleanup pending forever.
    const timer = window.setTimeout(() => { channel.port1.close(); reject(new Error('Notification worker did not acknowledge delivery.')); }, 6000);
    channel.port1.onmessage = event => {
      window.clearTimeout(timer); channel.port1.close();
      if (event.data.success) resolve(); else reject(new Error(event.data.error));
    };
    worker.postMessage({ type: 'notification:show', payload }, [channel.port2]);
  });
}

/** The provider delivers the shared occurrence through the worker's single queue, preventing races with background Web Push. */
export async function showSystemNotification(notice: SessionNotificationNotice, eventLabel: string, onOpen: () => void): Promise<() => void> {
  if (getSystemNotificationPermission() !== 'granted') return () => {};
  const name = Array.from(notice.sessionName);
  const body = `${name.length > 100 ? name.slice(0, 99).join('') + '…' : notice.sessionName}\n${eventLabel}`;
  const options: NotificationOptions = {
    body, tag: `cloudcli:${notice.id}`, silent: true, icon: appPath('/logo-128.png'),
    data: { sessionId: notice.sessionId, provider: notice.provider, sessionNotice: true, noticeId: notice.id, notice },
  };
  const registration = 'serviceWorker' in navigator
    ? await navigator.serviceWorker.getRegistration(appPath('/')).catch(() => undefined) : undefined;
  if (registration) {
    if (registration.active) await sendToWorker(registration.active, { title: notice.projectName, body, data: options.data });
    else await registration.showNotification(notice.projectName, options);
    return () => { void registration.getNotifications({ tag: options.tag }).then(items => items.filter(item => item.data?.noticeId === notice.id).forEach(item => item.close())).catch(() => {}); };
  }
  const notification = new Notification(notice.projectName, options);
  notification.onclick = () => { window.focus(); onOpen(); notification.close(); };
  return () => notification.close();
}
