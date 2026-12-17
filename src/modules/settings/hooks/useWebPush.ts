import { useCallback, useEffect, useRef, useState } from 'react';

import { api } from '@/shared/api';

type WebPushState = {
  permission: NotificationPermission | 'unsupported';
  isSubscribed: boolean;
  isLoading: boolean;
  error: string | null;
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
  const [error, setError] = useState<string | null>(null);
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
      const keyResponse = await api.settings.push.vapidPublicKey();
      if (!keyResponse.ok) throw new Error('Could not obtain the push subscription key.');
      const { publicKey } = await keyResponse.json();
      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      const subscription = existing ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey).buffer as ArrayBuffer });
      if (!existing) newlyCreated = subscription;
      const { endpoint, keys } = subscription.toJSON();
      const response = await api.settings.push.subscribe({ endpoint, keys });
      if (!response.ok || !(await response.json()).success) throw new Error('The server did not accept the push subscription.');
      setIsSubscribed(true);
      return true;
    } catch (failure) {
      if (newlyCreated) await newlyCreated.unsubscribe().catch(() => {});
      setError(failure instanceof Error ? failure.message : String(failure));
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
        if (!response.ok || !(await response.json()).success) throw new Error('The server did not remove the push subscription.');
        if (!await subscription.unsubscribe()) throw new Error('The browser did not remove the push subscription.');
      }
      setIsSubscribed(false);
      return true;
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); return false; }
    finally { changing.current = false; setIsLoading(false); }
  }, []);
  return { permission, isSubscribed, isLoading, error, subscribe, unsubscribe };
}
