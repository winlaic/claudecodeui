import { useMemo, useSyncExternalStore } from 'react';

import type { AppTab } from '@/shared/types';
import { WORKSPACE_VIEWS } from '@/shared/constants';
import { readUserPreference, subscribeToUserPreferences, writeUserPreference } from '@/shared/userSettings';

function readSnapshot(): string {
  const saved = readUserPreference<Record<string, unknown>>('uiPreferences', {}).hiddenWorkspaceViews;
  return JSON.stringify(Array.isArray(saved) ? saved.filter(value => typeof value === 'string' && value !== 'chat'
    && (WORKSPACE_VIEWS.some(view => view.id === value) || value.startsWith('plugin:'))) : ['shell']);
}

/** Workspace navigation and appearance settings share account-backed view visibility; Chat is always available. */
export function useWorkspaceViewPreferences() {
  const snapshot = useSyncExternalStore(subscribeToUserPreferences, readSnapshot);
  const hiddenViews = useMemo<AppTab[]>(() => JSON.parse(snapshot), [snapshot]);
  const setViewVisible = (id: AppTab, visible: boolean) => {
    if (id === 'chat') return;
    const hidden = new Set<AppTab>(JSON.parse(readSnapshot()));
    if (visible) hidden.delete(id);
    else hidden.add(id);
    writeUserPreference('uiPreferences', {
      ...readUserPreference<Record<string, unknown>>('uiPreferences', {}), hiddenWorkspaceViews: [...hidden],
    });
  };
  return { hiddenViews, setViewVisible };
}
