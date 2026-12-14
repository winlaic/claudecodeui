import { useLayoutEffect, useRef } from 'react';

/** SidebarContent reveals a confirmed creation once, without changing normal refresh or reading positions. */
export function useCreatedProjectScroll(projectId?: string | null) {
  const viewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (projectId && viewport.current) viewport.current.scrollTop = 0;
  }, [projectId]);
  return viewport;
}
