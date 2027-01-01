import { useCallback, useEffect, useRef, useState } from 'react';

import { api, readApiJson } from '@/shared/api';
import type { WebPushFailure } from '@/shared/types';

type WebPushState = {
  permission: NotificationPermission | 'unsupported';
  isSubscribed: boolean;
  isLoading: boolean;
  error: WebPushFailure | null;
  subscribe: () => Promise<boolean>;
  unsubscribe: () => Promise<boolean>;
};

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const base64 = (base64String + '='.repeat((4 - base64String.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(window.atob(base64), character => character.charCodeAt(0));
}

/** Settings owns this browser's optional background subscription; success means both browser and server accepted it. */
export function useWebPush(): WebPushState {
  // Permission belongs to this browser; a saved account preference cannot grant it.
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() => (
    typeof Notification === 'undefined' || !window.isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window)
      ? 'unsupported' : Notification.permission
  ));
  // A browser subscription and the account's saved delivery preference are distinct.
  const [isSubscribed, setIsSubscribed] = useState(false);
  // Prevents overlapping subscription changes and disables the setting while they settle.
  const [isLoading, setIsLoading] = useState(false);
  const changing = useRef(false);
  // Failures remain visible beside the setting instead of falsely reporting enabled.
  const [error, setError] = useState<WebPushFailure | null>(null);
  useEffect(() => {
    let active = true;
    const refresh = () => { if (permission !== 'unsupported') setPermission(Notification.permission); };
    window.addEventListener('focus', refresh);
    if (permission !== 'unsupported') void navigator.serviceWorker.ready.then(async registration => {
      const subscription = await registration.pushManager.getSubscription();
      if (active) setIsSubscribed(subscription !== null);
    }).catch(() => {});
    return () => { active = false; window.removeEventListener('focus', refresh); };
  }, [permission]);

  const subscribe = useCallback(async (): Promise<boolean> => {
    if (permission === 'unsupported' || changing.current) return false;
    changing.current = true; setIsLoading(true); setError(null);
    let newlyCreated: PushSubscription | null = null;
    try {
      const nextPermission = await Notification.requestPermission();
      setPermission(nextPermission);
      if (nextPermission !== 'granted') return false;
      const { publicKey } = await readApiJson<{ publicKey: string }>(await api.settings.push.vapidPublicKey());
      if (!publicKey || typeof publicKey !== 'string') throw new Error('INVALID_RESPONSE');
      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      const subscription = existing ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey).buffer as ArrayBuffer });
      if (!existing) newlyCreated = subscription;
      const { endpoint, keys } = subscription.toJSON();
      const response = await api.settings.push.subscribe({ endpoint, keys });
      if (!(await readApiJson<{ success: boolean }>(response)).success) throw new Error('INVALID_RESPONSE');
      setIsSubscribed(true);
      return true;
    } catch (failure) {
      if (newlyCreated) await newlyCreated.unsubscribe().catch(() => {});
      setError({ action: 'enable', details: failure });
      return false;
    } finally { changing.current = false; setIsLoading(false); }
  }, [permission]);
  const unsubscribe = useCallback(async (): Promise<boolean> => {
    if (changing.current) return false;
    changing.current = true; setIsLoading(true); setError(null);
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        const response = await api.settings.push.unsubscribe(subscription.endpoint);
        if (!(await readApiJson<{ success: boolean }>(response)).success) throw new Error('INVALID_RESPONSE');
        if (!await subscription.unsubscribe()) throw new Error('PUSH_UNSUBSCRIBE_FAILED');
      }
      setIsSubscribed(false);
      return true;
    } catch (failure) { setError({ action: 'disable', details: failure }); return false; }
    finally { changing.current = false; setIsLoading(false); }
  }, []);
  return { permission, isSubscribed, isLoading, error, subscribe, unsubscribe };
}
