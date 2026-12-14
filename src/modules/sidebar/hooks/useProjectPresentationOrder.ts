import { useCallback, useState } from 'react';

import type { Project } from '@/shared/types';

/** Sidebar controller keeps confirmed workspace selections ahead of normal name/date ordering. */
export function useProjectPresentationOrder() {
  // Retain user-requested workspace order across snapshots and identify every explicit presentation, including repeats.
  const [presentation, setPresentation] = useState({ projectIds: [] as string[], revision: 0 });
  const recordProjectPresentation = useCallback((projectId: string) => {
    setPresentation(previous => ({ projectIds: [projectId, ...previous.projectIds.filter(id => id !== projectId)], revision: previous.revision + 1 }));
  }, []);
  const applyPresentationOrder = useCallback((projects: Project[]): Project[] => {
    if (!presentation.projectIds.length) return projects;
    const ranks = new Map(presentation.projectIds.map((id, index) => [id, index]));
    // Stable sorting preserves star/name/date order for projects outside explicit workspace selections.
    return [...projects].sort((first, second) => (ranks.get(first.projectId) ?? ranks.size) - (ranks.get(second.projectId) ?? ranks.size));
  }, [presentation.projectIds]);
  return { recordProjectPresentation, applyPresentationOrder, createdProjectId: presentation.projectIds[0] ?? null, presentationRevision: presentation.revision };
}
