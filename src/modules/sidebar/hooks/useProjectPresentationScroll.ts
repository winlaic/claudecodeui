import { useLayoutEffect, useRef } from 'react';

/** SidebarContent reveals explicit workspace registration or reuse once; ordinary snapshots keep reading positions. */
export function useProjectPresentationScroll(projectId?: string | null, revision?: number) {
  const viewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (projectId && viewport.current) viewport.current.scrollTop = 0;
  }, [projectId, revision]);
  return viewport;
}
