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
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      channel.port1.onmessage = null;
      channel.port1.onmessageerror = null;
      channel.port1.close();
      channel.port2.close();
      if (error) reject(error); else resolve();
    };
    // A deployment may still have an older worker during an update. Bound the
    // acknowledgement wait rather than leaving native cleanup pending forever.
    const timer = window.setTimeout(() => finish(new Error('Notification worker did not acknowledge delivery.')), 6000);
    channel.port1.onmessage = event => {
      if (event.data?.success === true) finish();
      else finish(new Error(typeof event.data?.error === 'string' ? event.data.error : 'Notification worker rejected delivery.'));
    };
    channel.port1.onmessageerror = () => finish(new Error('Notification worker acknowledgement could not be decoded.'));
    try { worker.postMessage({ type: 'notification:show', payload }, [channel.port2]); }
    catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
  });
}

/** The provider uses the worker's shared queue, with registration delivery when a worker cannot acknowledge the occurrence. */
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
    if (registration.active) {
      try { await sendToWorker(registration.active, { title: notice.projectName, body, data: options.data }); }
      catch {
        // A lost acknowledgement does not prove a lost display. Check the same occurrence tag before falling back.
        const existing = await registration.getNotifications({ tag: options.tag }).catch(() => []);
        if (!existing.length) await registration.showNotification(notice.projectName, options);
      }
    } else await registration.showNotification(notice.projectName, options);
    return () => { void registration.getNotifications({ tag: options.tag }).then(items => items.filter(item => item.data?.noticeId === notice.id).forEach(item => item.close())).catch(() => {}); };
  }
  const notification = new Notification(notice.projectName, options);
  notification.onclick = () => { window.focus(); onOpen(); notification.close(); };
  return () => notification.close();
}
