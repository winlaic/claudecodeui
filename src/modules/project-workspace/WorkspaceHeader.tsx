import type { Dispatch, SetStateAction } from 'react';

import type { AppTab, Project, ProjectSession } from '@/shared/types';
import MobileMenuButton from '@/modules/project-workspace/MobileMenuButton';
import WorkspaceTabs from '@/modules/project-workspace/WorkspaceTabs';
import WorkspaceTitle from '@/modules/project-workspace/WorkspaceTitle';
import { useLiquidGlassDeviceGroup } from '@/shared/hooks/useLiquidGlassDeviceGroup';
import { NotificationTray } from '@/modules/session-notifications';

type WorkspaceHeaderProps = {
  activeTab: AppTab;
  setActiveTab: Dispatch<SetStateAction<AppTab>>;
  selectedProject: Project;
  selectedSession: ProjectSession | null;
  shouldShowTasksTab: boolean;
  shouldShowBrowserTab: boolean;
  sidebarDrawer?: boolean;
  onMenuClick: () => void;
  /** Persists a new title for a session; resolves false when the backend refuses it. */
  onRenameSession: (sessionId: string, summary: string) => Promise<boolean>;
};

/** WorkspaceMain keeps floating phone controls and the desktop title/tab bar. */
export default function WorkspaceHeader({
  activeTab,
  setActiveTab,
  selectedProject,
  selectedSession,
  shouldShowTasksTab,
  shouldShowBrowserTab,
  sidebarDrawer,
  onMenuClick,
  onRenameSession,
}: WorkspaceHeaderProps) {
  const compactDevice = useLiquidGlassDeviceGroup() === 'mobile';
  if (compactDevice) return <header className="workspace-header workspace-header-mobile">
    <div data-workspace-top-controls>
      <MobileMenuButton onMenuClick={onMenuClick} />
      <NotificationTray>{notification => <WorkspaceTabs activeTab={activeTab} setActiveTab={setActiveTab}
        notification={notification} shouldShowTasksTab={shouldShowTasksTab} shouldShowBrowserTab={shouldShowBrowserTab} />}</NotificationTray>
    </div>
  </header>;
  return (
    <header className="liquid-header pwa-header-safe workspace-header flex-shrink-0 border-b border-border/60 px-3 py-1.5 sm:px-4 sm:py-2">
      <div className="flex min-w-0 items-center gap-3">
        {/* A narrow mouse window also uses the drawer, with no docked sidebar trigger. */}
        {sidebarDrawer && <MobileMenuButton onMenuClick={onMenuClick} />}
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:max-w-[min(34%,24rem)] sm:flex-[1_1_18rem]">
          <WorkspaceTitle
            activeTab={activeTab}
            selectedProject={selectedProject}
            selectedSession={selectedSession}
            shouldShowTasksTab={shouldShowTasksTab}
            onRenameSession={onRenameSession}
          />
        </div>

        <div data-workspace-navigation className="-mx-3 min-w-0 sm:mx-0 sm:flex-1">
          <div className="flex justify-end">
            <NotificationTray>{notification => <WorkspaceTabs
              notification={notification}
              activeTab={activeTab}
              setActiveTab={setActiveTab}
              shouldShowTasksTab={shouldShowTasksTab}
              shouldShowBrowserTab={shouldShowBrowserTab}
            />}</NotificationTray>
          </div>
        </div>
      </div>
    </header>
  );
}
