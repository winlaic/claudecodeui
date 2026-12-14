import { useCallback, useState } from 'react';

import type { Project } from '@/shared/types';

/** Sidebar controller keeps confirmed project creations ahead of its normal name/date ordering. */
export function useCreatedProjectOrder() {
  // Creation order is a view decision, retained while background project snapshots refresh.
  const [createdProjectIds, setCreatedProjectIds] = useState<string[]>([]);
  const recordProjectCreation = useCallback((projectId: string) => {
    setCreatedProjectIds(previous => [projectId, ...previous.filter(id => id !== projectId)]);
  }, []);
  const applyCreationOrder = useCallback((projects: Project[]): Project[] => {
    if (!createdProjectIds.length) return projects;
    const ranks = new Map(createdProjectIds.map((id, index) => [id, index]));
    // Stable sorting preserves the existing star/name/date order for all other projects.
    return [...projects].sort((first, second) => (ranks.get(first.projectId) ?? ranks.size) - (ranks.get(second.projectId) ?? ranks.size));
  }, [createdProjectIds]);
  return { recordProjectCreation, applyCreationOrder, createdProjectId: createdProjectIds[0] ?? null };
}
