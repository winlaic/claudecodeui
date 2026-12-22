import { useMemo, useSyncExternalStore } from 'react';

import type { LiquidGlassPreferences } from '@/shared/types';
import { LIQUID_GLASS_LOW_EFFECTS } from '@/shared/constants';
import { readUserPreference, subscribeToUserPreferences, writeUserPreference } from '@/shared/userSettings';
import { getLiquidGlassDeviceGroup, normalizeLiquidGlassPreferences } from '@/shared/utils';

function preferenceKey() {
  return getLiquidGlassDeviceGroup() === 'mobile' ? 'liquidGlassMobile' : 'liquidGlassDesktop';
}

function defaultPreferences(): LiquidGlassPreferences {
  return getLiquidGlassDeviceGroup() === 'mobile' ? normalizeLiquidGlassPreferences(LIQUID_GLASS_LOW_EFFECTS) : {};
}

function readSnapshot(): string {
  const saved = readUserPreference<unknown>(preferenceKey(), undefined);
  if (saved !== undefined) return JSON.stringify(saved);
  // Keep existing desktop tuning; old shared settings must not opt tablets into expensive effects.
  const legacy = readUserPreference<{ liquidGlass?: unknown }>('uiPreferences', {})?.liquidGlass;
  return JSON.stringify(getLiquidGlassDeviceGroup() === 'desktop' ? legacy ?? {} : defaultPreferences());
}

function updatePreferences(patch: Partial<LiquidGlassPreferences> | null): void {
  const preferences = patch === null ? defaultPreferences()
    : normalizeLiquidGlassPreferences({ ...normalizeLiquidGlassPreferences(JSON.parse(readSnapshot())), ...patch, preset: 'custom' });
  writeUserPreference(preferenceKey(), preferences);
}

function selectPreset(preset: 'full' | 'low' | 'custom'): void {
  if (preset === 'custom') { updatePreferences({}); return; }
  writeUserPreference(preferenceKey(), preset === 'full' ? {} : { ...LIQUID_GLASS_LOW_EFFECTS });
}

/** Settings edits the shared store; glass consumers subscribe so Glisse refits its optical maps without remounting the editor. */
export function useLiquidGlassPreferences() {
  const snapshot = useSyncExternalStore(subscribeToUserPreferences, readSnapshot);
  const preferences = useMemo(() => normalizeLiquidGlassPreferences(JSON.parse(snapshot)), [snapshot]);
  const preset = preferences.preset ?? (Object.keys(preferences).length ? 'custom' : 'full');
  const isDefault = JSON.stringify(preferences) === JSON.stringify(defaultPreferences());
  return { preferences, preset, isDefault, deviceGroup: getLiquidGlassDeviceGroup(), updatePreferences, selectPreset };
}
