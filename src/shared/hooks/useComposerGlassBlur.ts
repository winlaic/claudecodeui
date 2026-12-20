import { useCallback, useSyncExternalStore } from 'react';

import { readUserPreference, subscribeToUserPreferences, writeUserPreference } from '@/shared/userSettings';

function validRadius(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 12;
}

function readRadius() {
  const value = readUserPreference<{ composerGlassBlur?: unknown }>('uiPreferences', {}).composerGlassBlur;
  return validRadius(value) ? value : 2;
}

/** Chat's glass renderer and the appearance settings share a live, persisted blur radius in CSS pixels. */
export function useComposerGlassBlur() {
  const radius = useSyncExternalStore(subscribeToUserPreferences, readRadius);
  const setRadius = useCallback((value: number) => {
    if (!validRadius(value)) return;
    const stored = readUserPreference<Record<string, unknown>>('uiPreferences', {});
    writeUserPreference('uiPreferences', { ...stored, composerGlassBlur: value });
  }, []);
  return [radius, setRadius] as const;
}
