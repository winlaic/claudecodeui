import { memo } from 'react';
import type { CSSProperties } from 'react';
import { SidebarInset, SidebarProvider } from 'glisse';

import { ProjectNotifications } from '@/modules/project-workspace/ProjectNotifications';
import ProjectEffects from '@/modules/project-workspace/controllers/ProjectEffects';
import type { ProjectWorkspaceShellProps } from '@/shared/types';
import ProjectCommandPalette from '@/modules/project-workspace/ProjectCommandPalette';
import ProjectMainRegion from '@/modules/project-workspace/ProjectMainRegion';
import ProjectQuickSettingsRegion from '@/modules/project-workspace/ProjectQuickSettingsRegion';
import ProjectSidebarRegion from '@/modules/project-workspace/ProjectSidebarRegion';
import { useSetUiPreference, useUiPreferences } from '@/shared/context/UiPreferencesContext';
import { useSidebarWidth } from '@/shared/hooks/useSidebarWidth';

/** Rendered by ProjectWorkspaceRoute to lay out the workspace sidebar, main region and global overlays. */
function ProjectWorkspaceShell({
  isMobile,
  ws,
  sendMessage,
  navigate,
}: ProjectWorkspaceShellProps) {
  const { sidebarVisible } = useUiPreferences();
  const setPreference = useSetUiPreference();
  const sizing = useSidebarWidth();
  return (
    <ProjectNotifications navigate={navigate}>
    <SidebarProvider
      open={sidebarVisible} onOpenChange={visible => setPreference('sidebarVisible', visible)} breakpoint={0}
      // Non-scrolling controls must not pan the visual viewport when the keyboard reduces its bounds; scroll containers opt into panning.
      className="liquid-workspace workspace-sidebar-layout fixed inset-0 flex min-h-0 touch-none bg-background"
      style={{ bottom: 'var(--keyboard-height, 0px)', '--lg-sidebar-width': `${sizing.width}px`, '--lg-sidebar-inset': '0px', '--lg-sidebar-radius': '0px' } as CSSProperties}
    >
      <ProjectEffects />
      <ProjectSidebarRegion isMobile={isMobile} {...sizing} />

      <SidebarInset className="liquid-main z-0 flex min-w-0 flex-1 flex-col">
        <ProjectMainRegion
          isMobile={isMobile}
          ws={ws}
          sendMessage={sendMessage}
          navigate={navigate}
        />
      </SidebarInset>

      <ProjectCommandPalette />
      {/* Last flex child on purpose: when pinned it docks to the right of the main region. */}
      <ProjectQuickSettingsRegion />
    </SidebarProvider>
    </ProjectNotifications>
  );
}

export default memo(ProjectWorkspaceShell);
