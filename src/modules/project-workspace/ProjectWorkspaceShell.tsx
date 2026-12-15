import { memo, useRef } from 'react';

import ProjectEffects from '@/modules/project-workspace/controllers/ProjectEffects';
import { LiquidGlassInteractionContext } from '@/shared/context/LiquidGlassInteractionContext';
import type { ProjectWorkspaceShellProps } from '@/shared/types';
import ProjectCommandPalette from '@/modules/project-workspace/ProjectCommandPalette';
import ProjectMainRegion from '@/modules/project-workspace/ProjectMainRegion';
import ProjectQuickSettingsRegion from '@/modules/project-workspace/ProjectQuickSettingsRegion';
import ProjectSidebarRegion from '@/modules/project-workspace/ProjectSidebarRegion';

/** Rendered by ProjectWorkspaceRoute to lay out the workspace sidebar, main region and global overlays. */
function ProjectWorkspaceShell({
  isMobile,
  ws,
  sendMessage,
  navigate,
}: ProjectWorkspaceShellProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  return (
    <LiquidGlassInteractionContext.Provider value={frameRef}>
      <div
        ref={frameRef}
        // Non-scrolling controls must not pan the visual viewport when the keyboard reduces its bounds; scroll containers opt into panning.
        className="liquid-workspace fixed inset-0 flex touch-none bg-background"
        style={{ bottom: 'var(--keyboard-height, 0px)' }}
      >
        <ProjectEffects navigate={navigate} />
        <ProjectSidebarRegion isMobile={isMobile} />

        <div className="liquid-main flex min-w-0 flex-1 flex-col">
          <ProjectMainRegion
            isMobile={isMobile}
            ws={ws}
            sendMessage={sendMessage}
            navigate={navigate}
          />
        </div>

        <ProjectCommandPalette />
        {/* Last flex child on purpose: when pinned it docks to the right of the main region. */}
        <ProjectQuickSettingsRegion />
      </div>
    </LiquidGlassInteractionContext.Provider>
  );
}

export default memo(ProjectWorkspaceShell);
