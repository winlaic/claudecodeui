import { useMemo, useSyncExternalStore } from 'react';

import type { LiquidGlassPreferences } from '@/shared/types';
import { LIQUID_GLASS_FULL_EFFECTS, LIQUID_GLASS_LOW_EFFECTS } from '@/shared/constants';
import { useLiquidGlassDeviceGroup } from '@/shared/hooks/useLiquidGlassDeviceGroup';
import { readUserPreference, subscribeToUserPreferences, writeUserPreference } from '@/shared/userSettings';
import { normalizeLiquidGlassPreferences } from '@/shared/utils';

function preferenceKey(group: 'desktop' | 'mobile') {
  return group === 'mobile' ? 'liquidGlassMobile' : 'liquidGlassDesktop';
}

function defaultPreferences(group: 'desktop' | 'mobile'): LiquidGlassPreferences {
  return normalizeLiquidGlassPreferences(group === 'mobile' ? LIQUID_GLASS_LOW_EFFECTS : LIQUID_GLASS_FULL_EFFECTS);
}

function readSnapshot(group: 'desktop' | 'mobile'): string {
  const saved = readUserPreference<unknown>(preferenceKey(group), undefined);
  if (saved !== undefined) {
    const normalized = normalizeLiquidGlassPreferences(saved);
    if (normalized.preset === 'low') return JSON.stringify(LIQUID_GLASS_LOW_EFFECTS);
    if (normalized.preset === 'full' || Object.keys(normalized).length === 0) return JSON.stringify(LIQUID_GLASS_FULL_EFFECTS);
    return JSON.stringify({ ...LIQUID_GLASS_FULL_EFFECTS, ...normalized, preset: 'custom' });
  }
  // Keep existing desktop tuning; old shared settings must not opt tablets into expensive effects.
  const legacy = readUserPreference<{ liquidGlass?: unknown }>('uiPreferences', {})?.liquidGlass;
  return JSON.stringify(legacy && group === 'desktop'
    ? { ...LIQUID_GLASS_FULL_EFFECTS, ...normalizeLiquidGlassPreferences(legacy), preset: 'custom' }
    : defaultPreferences(group));
}

function updatePreferences(patch: Partial<LiquidGlassPreferences> | null, group: 'desktop' | 'mobile'): void {
  const preferences = patch === null ? defaultPreferences(group)
    : normalizeLiquidGlassPreferences({ ...normalizeLiquidGlassPreferences(JSON.parse(readSnapshot(group))), ...patch, preset: 'custom' });
  writeUserPreference(preferenceKey(group), preferences);
}

function selectPreset(preset: 'full' | 'low' | 'custom', group: 'desktop' | 'mobile'): void {
  if (preset === 'custom') { updatePreferences({}, group); return; }
  writeUserPreference(preferenceKey(group), preset === 'full' ? { ...LIQUID_GLASS_FULL_EFFECTS } : { ...LIQUID_GLASS_LOW_EFFECTS });
}

/** Settings edits the shared store; glass consumers subscribe so Glisse refits its optical maps without remounting the editor. */
export function useLiquidGlassPreferences() {
  const deviceGroup = useLiquidGlassDeviceGroup();
  const snapshot = useSyncExternalStore(subscribeToUserPreferences, () => readSnapshot(deviceGroup), () => readSnapshot('desktop'));
  const preferences = useMemo(() => normalizeLiquidGlassPreferences(JSON.parse(snapshot)), [snapshot]);
  const preset = preferences.preset ?? 'custom';
  const isDefault = JSON.stringify(preferences) === JSON.stringify(defaultPreferences(deviceGroup));
  return {
    preferences, preset, isDefault, deviceGroup,
    updatePreferences: (patch: Partial<LiquidGlassPreferences> | null) => updatePreferences(patch, deviceGroup),
    selectPreset: (nextPreset: 'full' | 'low' | 'custom') => selectPreset(nextPreset, deviceGroup),
  };
}
