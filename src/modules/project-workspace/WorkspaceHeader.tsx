import type { Dispatch, SetStateAction } from 'react';

import type { AppTab, Project, ProjectSession } from '@/shared/types';
import { cn } from '@/shared/utils';
import MobileMenuButton from '@/modules/project-workspace/MobileMenuButton';
import WorkspaceConnectionStatus from '@/modules/project-workspace/WorkspaceConnectionStatus';
import WorkspaceTabs from '@/modules/project-workspace/WorkspaceTabs';
import WorkspaceTitle from '@/modules/project-workspace/WorkspaceTitle';

type WorkspaceHeaderProps = {
  activeTab: AppTab;
  setActiveTab: Dispatch<SetStateAction<AppTab>>;
  selectedProject: Project;
  selectedSession: ProjectSession | null;
  shouldShowTasksTab: boolean;
  shouldShowBrowserTab: boolean;
  isMobile: boolean;
  onMenuClick: () => void;
  /** Persists a new title for a session; resolves false when the backend refuses it. */
  onRenameSession: (sessionId: string, summary: string) => Promise<boolean>;
};

/** WorkspaceMain places the title and connection status beside mobile view navigation or the desktop tab bar. */
export default function WorkspaceHeader({
  activeTab,
  setActiveTab,
  selectedProject,
  selectedSession,
  shouldShowTasksTab,
  shouldShowBrowserTab,
  isMobile,
  onMenuClick,
  onRenameSession,
}: WorkspaceHeaderProps) {
  return (
    <header className="liquid-header pwa-header-safe workspace-header flex-shrink-0 border-b border-border/60 px-3 py-1.5 sm:px-4 sm:py-2">
      <div className="flex min-w-0 items-center gap-3">
        <div className={cn('flex min-w-0 flex-1 items-center gap-2', !isMobile && 'sm:max-w-[min(34%,24rem)] sm:flex-[1_1_18rem]')}>
          {isMobile && <MobileMenuButton onMenuClick={onMenuClick} />}
          <WorkspaceTitle
            activeTab={activeTab}
            selectedProject={selectedProject}
            selectedSession={selectedSession}
            shouldShowTasksTab={shouldShowTasksTab}
            onRenameSession={onRenameSession}
          />
          <WorkspaceConnectionStatus />
          {isMobile && <WorkspaceTabs mobile activeTab={activeTab} setActiveTab={setActiveTab}
            shouldShowTasksTab={shouldShowTasksTab} shouldShowBrowserTab={shouldShowBrowserTab} />}
        </div>

        {!isMobile && <div data-workspace-navigation className="-mx-3 min-w-0 sm:mx-0 sm:flex-1">
          <div className="flex justify-end">
            <WorkspaceTabs
              activeTab={activeTab}
              setActiveTab={setActiveTab}
              shouldShowTasksTab={shouldShowTasksTab}
              shouldShowBrowserTab={shouldShowBrowserTab}
            />
          </div>
        </div>}
      </div>
    </header>
  );
}
