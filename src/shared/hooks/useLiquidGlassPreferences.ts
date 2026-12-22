import { useMemo, useSyncExternalStore } from 'react';

import type { LiquidGlassPreferences } from '@/shared/types';
import { readUserPreference, subscribeToUserPreferences, writeUserPreference } from '@/shared/userSettings';
import { normalizeLiquidGlassPreferences } from '@/shared/utils';

function readUiPreferences(): Record<string, unknown> {
  const value = readUserPreference<unknown>('uiPreferences', {});
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function readSnapshot(): string {
  return JSON.stringify(readUiPreferences().liquidGlass ?? null);
}

function updatePreferences(patch: Partial<LiquidGlassPreferences> | null): void {
  const ui = { ...readUiPreferences() };
  if (patch === null) delete ui.liquidGlass;
  else ui.liquidGlass = normalizeLiquidGlassPreferences({ ...normalizeLiquidGlassPreferences(ui.liquidGlass), ...patch });
  writeUserPreference('uiPreferences', ui);
}

/** Settings edits the shared store; glass consumers subscribe so Glisse refits its optical maps without remounting the editor. */
export function useLiquidGlassPreferences() {
  const snapshot = useSyncExternalStore(subscribeToUserPreferences, readSnapshot);
  const preferences = useMemo(() => normalizeLiquidGlassPreferences(JSON.parse(snapshot)), [snapshot]);
  return { preferences, updatePreferences };
}
