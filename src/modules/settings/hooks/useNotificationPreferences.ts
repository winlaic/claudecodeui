import { useCallback, useEffect, useRef, useState } from 'react';

import { useOptionalSessionNotificationActions } from '@/modules/session-notifications';
import { api, readApiJson } from '@/shared/api';
import type { NotificationPreferencesState } from '@/shared/types';
import { createDefaultNotificationPreferences, normalizeNotificationPreferences, setNotificationSoundEnabled } from '@/shared/utils';

type NotificationPreferencesResponse = {
  success: boolean;
  preferences?: NotificationPreferencesState;
};

const asError = (error: unknown) => error instanceof Error ? error : new Error(String(error));

/** The settings controller persists notifications independently so a failed read cannot turn unrelated edits into writes. */
export function useNotificationPreferences(isOpen: boolean) {
  const actions = useOptionalSessionNotificationActions();
  // Only a successful read creates an editable draft. Keep failed saves visible for retry.
  const [preferences, setPreferences] = useState<NotificationPreferencesState>(createDefaultNotificationPreferences);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<Error | null>(null);
  const [saveError, setSaveError] = useState<Error | null>(null);
  const requests = useRef({ revision: 0 });
  const draft = useRef<NotificationPreferencesState | null>(null);
  const writes = useRef(Promise.resolve());

  const loadNotificationPreferences = useCallback(async () => {
    const request = ++requests.current.revision;
    // Reopening during a save must not discard a newer queued edit or read stale data.
    await writes.current;
    if (request !== requests.current.revision) return;
    setLoading(true);
    setLoadError(null);
    setSaveError(null);
    draft.current = null;
    try {
      const data = await readApiJson<NotificationPreferencesResponse>(await api.settings.notificationPreferences());
      if (request !== requests.current.revision) return;
      if (!data.success || !data.preferences || typeof data.preferences !== 'object' || Array.isArray(data.preferences)) {
        throw new Error('INVALID_RESPONSE');
      }
      const value = normalizeNotificationPreferences(data.preferences);
      draft.current = value;
      setPreferences(value);
      setNotificationSoundEnabled(value.channels.sound);
    } catch (error) {
      if (request === requests.current.revision) setLoadError(asError(error));
    } finally {
      if (request === requests.current.revision) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const active = requests.current;
    if (isOpen) void loadNotificationPreferences();
    return () => { active.revision++; };
  }, [isOpen, loadNotificationPreferences]);

  const setNotificationPreferences = (change: NotificationPreferencesState | ((prev: NotificationPreferencesState) => NotificationPreferencesState)) => {
    if (!draft.current) return;
    const next = typeof change === 'function' ? change(draft.current) : change;
    draft.current = next;
    setPreferences(next);
    setNotificationSoundEnabled(next.channels.sound);
    setSaveError(null);
    // Serialize whole-document writes. While one is in flight, only the latest pending draft matters.
    writes.current = writes.current.then(async () => {
      if (draft.current !== next) return;
      try {
        const response = await api.settings.saveNotificationPreferences(next);
        if (!(await readApiJson<NotificationPreferencesResponse>(response)).success) throw new Error('INVALID_RESPONSE');
        actions?.updatePreferences(next);
      } catch (error) {
        if (draft.current === next) setSaveError(asError(error));
      }
    });
    return writes.current;
  };

  return {
    notificationPreferences: preferences,
    setNotificationPreferences,
    isLoadingNotificationPreferences: loading,
    notificationLoadError: loadError,
    notificationSaveError: saveError,
    loadNotificationPreferences,
    retryNotificationSave: () => setNotificationPreferences(preferences),
  };
}
