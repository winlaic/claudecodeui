import { useState } from 'react';

import type { Project, ProjectSortOrder } from '@/shared/types';
import { sortProjects } from '@/modules/sidebar/utils/sidebarProjectFormatting';

/** Sidebar controller retains activity order across snapshots while applying current project metadata. */
export function useProjectActivityOrder(projects: Project[], sortOrder: ProjectSortOrder): Project[] {
  // Hysteresis needs the previous order; retaining the input identity also avoids sorting unrelated renders.
  const [ordering, setOrdering] = useState(() => ({
    inputProjects: projects, sortOrder, orderedProjects: sortProjects(projects, sortOrder),
  }));

  if (ordering.inputProjects !== projects || ordering.sortOrder !== sortOrder) {
    const orderedProjects = sortProjects(projects, sortOrder,
      ordering.sortOrder === sortOrder ? ordering.orderedProjects : []);
    // Adjust this component's state before commit so neither stale rows nor an
    // intermediate strict sort are painted. Changing sort mode starts fresh.
    setOrdering({ inputProjects: projects, sortOrder, orderedProjects });
    return orderedProjects;
  }

  return ordering.orderedProjects;
}
