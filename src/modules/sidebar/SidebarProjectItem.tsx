import { memo, useEffect, useRef, useState } from 'react';
import { Check, ChevronRight, Edit3, Folder, MoreHorizontal, Plus, Star, Trash2, X } from 'lucide-react';
import type { TFunction } from 'i18next';
import { SidebarGroup, SidebarGroupContent, SidebarMenuButton, SidebarMenuItem, SidebarMenuAction } from 'glisse';

import { ActionMenu } from '@/shared/ui';
import { cn } from '@/shared/utils';
import type { LLMProvider, MCPServerStatus, Project, ProjectSession, SessionWithProvider, SidebarSessionSelection } from '@/shared/types';
import SidebarProjectSessions from '@/modules/sidebar/SidebarProjectSessions';

type SidebarProjectItemProps = {
  project: Project;
  selectedProject: Project | null;
  selectedSession: ProjectSession | null;
  isExpanded: boolean;
  isDeleting: boolean;
  isStarred: boolean;
  /** Resolved for this row: only the project being renamed re-renders on a keystroke. */
  isEditing: boolean;
  renameDraft: string;
  includeOffPagePins?: boolean;
  sessions: SessionWithProvider[];
  initialSessionsLoaded: boolean;
  isLoadingMoreSessions: boolean;
  currentTime: Date;
  /** The session being renamed, when it belongs to this project. */
  sessionRenameId: string | null;
  sessionRenameDraft: string;
  tasksEnabled: boolean;
  mcpServerStatus: MCPServerStatus;
  onRenameDraftChange: (name: string) => void;
  onToggleProject: (projectId: string) => void;
  onProjectSelect: (project: Project) => void;
  onToggleStarProject: (projectId: string) => void;
  onStartEditingProject: (project: Project) => void;
  onCancelEditingProject: () => void;
  onSaveProjectName: (projectId: string, nextName: string) => void;
  onDeleteProject: (project: Project) => void;
  onSessionSelect: (session: SessionWithProvider, projectName: string) => void;
  onArchiveSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string, sessionTitle: string) => void;
  onForkSession?: (session: SessionWithProvider) => void;
  onLoadMoreSessions: (projectId: string) => void;
  activeSessions: ReadonlySet<string>;
  backgroundSessionIds: ReadonlySet<string>;
  attentionSessionIds: ReadonlySet<string>;
  failedSessionIds?: ReadonlySet<string>;
  onNewSession: (project: Project) => void;
  onStartEditingSession: (projectId: string, sessionId: string, initialName: string) => void;
  onCancelEditingSession: () => void;
  onSaveEditingSession: (projectName: string, sessionId: string, summary: string, provider: LLMProvider) => void;
  /** The sessions ticked in this project's list, or null when it is not the one selecting. */
  selectedSessionIds: ReadonlySet<string> | null;
  onSetSessionSelection: (selection: SidebarSessionSelection) => void;
  onToggleSessionSelected: (projectId: string, sessionId: string) => void;
  onCancelSessionSelection: () => void;
  onDeleteSelectedSessions: (sessionIds: string[]) => void;
  t: TFunction;
};

/** SidebarProjectList renders a compact project heading with independent menu, create and disclosure actions. */
function SidebarProjectItem({
  project, selectedProject, selectedSession, isExpanded, isDeleting, isStarred, isEditing, renameDraft,
  includeOffPagePins = true, sessions, initialSessionsLoaded, isLoadingMoreSessions, currentTime,
  sessionRenameId, sessionRenameDraft, onRenameDraftChange, onToggleProject, onProjectSelect, onToggleStarProject,
  onStartEditingProject, onCancelEditingProject, onSaveProjectName, onDeleteProject, onSessionSelect,
  onArchiveSession, onDeleteSession, onForkSession, onLoadMoreSessions, activeSessions, backgroundSessionIds,
  attentionSessionIds, failedSessionIds, onNewSession, onStartEditingSession, onCancelEditingSession,
  onSaveEditingSession, selectedSessionIds, onSetSessionSelection, onToggleSessionSelected,
  onCancelSessionSelection, onDeleteSelectedSessions, t,
}: SidebarProjectItemProps) {
  const isSelected = selectedProject?.projectId === project.projectId;
  const renameInputRef = useRef<HTMLInputElement>(null);
  const saveProjectName = () => onSaveProjectName(project.projectId, renameDraft);
  const toggleProject = () => onToggleProject(project.projectId);
  // Retain rows through the closing transition, then release their DOM.
  const [retainSessions, setRetainSessions] = useState(isExpanded);
  if (isExpanded && !retainSessions) setRetainSessions(true);
  useEffect(() => {
    if (isExpanded || !retainSessions) return;
    const timer = window.setTimeout(() => setRetainSessions(false), 350);
    return () => window.clearTimeout(timer);
  }, [isExpanded, retainSessions]);

  useEffect(() => {
    if (!isEditing) return;
    const input = renameInputRef.current;
    input?.focus();
    input?.select();
    let frame = 0;
    const revealInput = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => input?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }));
    };
    revealInput();
    window.visualViewport?.addEventListener('resize', revealInput);
    return () => {
      cancelAnimationFrame(frame);
      window.visualViewport?.removeEventListener('resize', revealInput);
    };
  }, [isEditing]);

  return (
    <SidebarMenuItem><SidebarGroup collapsible open={isExpanded} onOpenChange={toggleProject} className={cn(isDeleting && 'pointer-events-none opacity-50')}>
      <div className="sidebar-project-heading">
        <div className="sidebar-project-surface flex min-w-0 items-center gap-0.5 rounded-lg px-1 py-1"
          data-project-selected={isSelected}>
          {isEditing ? (
            <form className="flex min-w-0 flex-1 items-center gap-1 pl-2" onSubmit={event => { event.preventDefault(); saveProjectName(); }}>
              <input ref={renameInputRef} aria-label={t('projects.projectNamePlaceholder')}
                value={renameDraft} onChange={event => onRenameDraftChange(event.target.value)}
                className="sidebar-project-rename min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
                autoComplete="off"
                onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onCancelEditingProject(); } }} />
              <button type="submit" className="sidebar-project-action" aria-label={t('actions.save')} title={t('actions.save')}>
                <Check aria-hidden className="h-3.5 w-3.5" />
              </button>
              <button type="button" className="sidebar-project-action" onClick={onCancelEditingProject}
                aria-label={t('actions.cancel')} title={t('actions.cancel')}>
                <X aria-hidden className="h-3.5 w-3.5" />
              </button>
            </form>
          ) : (
            <>
              <SidebarMenuButton className="sidebar-project-name min-w-0 flex-1"
                title={project.fullPath} onClick={() => {
                  if (!isSelected) onProjectSelect(project);
                  toggleProject();
                }}>
                <Folder aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" strokeWidth={1.6} />
                <span className="sidebar-project-title truncate">{project.displayName}</span>
              </SidebarMenuButton>
              <ActionMenu label={t('projects.options', 'Project options')} ariaLabel={t('projects.options', 'Project options')}
                icon={MoreHorizontal} iconOnly portal variant="ghost" size="icon"
                renderTrigger={props => <SidebarMenuAction {...props} className="sidebar-project-action" style={{ position: 'static' }}><MoreHorizontal /></SidebarMenuAction>}
                triggerClassName="sidebar-project-action h-8 w-8 p-0 hover:bg-muted/60" menuClassName="sidebar-project-menu w-[260px] max-w-[calc(100vw-1rem)] rounded-xl bg-[rgb(var(--glass-surface))]"
                items={[
                  { key: 'favorite', label: isStarred ? t('tooltips.removeFromFavorites') : t('tooltips.addToFavorites'),
                    icon: Star, onSelect: () => onToggleStarProject(project.projectId) },
                  { key: 'rename', label: t('actions.rename'), icon: Edit3, onSelect: () => onStartEditingProject(project) },
                  { key: 'remove', label: t('projects.deleteProject'), icon: Trash2, showDividerBefore: true,
                    onSelect: () => onDeleteProject(project) },
                ]} />
              <SidebarMenuAction className="sidebar-project-action" style={{ position: 'static' }} title={t('sessions.newSession')}
                aria-label={t('sessions.newSession')} onClick={() => { if (!isSelected) onProjectSelect(project); onNewSession(project); }}>
                <Plus aria-hidden className="h-3.5 w-3.5" />
              </SidebarMenuAction>
              <SidebarMenuAction className="sidebar-project-action" style={{ position: 'static' }} onClick={toggleProject} aria-expanded={isExpanded}
                aria-label={t(isExpanded ? 'projects.collapseSessions' : 'projects.expandSessions')}
                title={t(isExpanded ? 'projects.collapseSessions' : 'projects.expandSessions')}>
                <ChevronRight aria-hidden className={cn('h-3.5 w-3.5 transition-transform duration-200 ease-out motion-reduce:transition-none', isExpanded && 'rotate-90')} />
              </SidebarMenuAction>
            </>
          )}
        </div>
      </div>
      <SidebarGroupContent className="sidebar-project-sessions" inert={!isExpanded} aria-hidden={!isExpanded}>
      <SidebarProjectSessions
        project={project} isExpanded={isExpanded || retainSessions} includeOffPagePins={includeOffPagePins} sessions={sessions}
        selectedSession={selectedSession} initialSessionsLoaded={initialSessionsLoaded} hasMoreSessions={Boolean(project.sessionMeta?.hasMore)}
        isLoadingMoreSessions={isLoadingMoreSessions} activeSessions={activeSessions} backgroundSessionIds={backgroundSessionIds}
        attentionSessionIds={attentionSessionIds} failedSessionIds={failedSessionIds} currentTime={currentTime}
        sessionRenameId={sessionRenameId} sessionRenameDraft={sessionRenameDraft} onRenameDraftChange={onRenameDraftChange}
        onStartEditingSession={onStartEditingSession} onCancelEditingSession={onCancelEditingSession}
        onSaveEditingSession={onSaveEditingSession} onProjectSelect={onProjectSelect} onSessionSelect={onSessionSelect}
        onArchiveSession={onArchiveSession} onDeleteSession={onDeleteSession} onForkSession={onForkSession}
        onLoadMoreSessions={onLoadMoreSessions} selectedSessionIds={selectedSessionIds} onSetSessionSelection={onSetSessionSelection}
        onToggleSessionSelected={onToggleSessionSelected} onCancelSessionSelection={onCancelSessionSelection}
        onDeleteSelectedSessions={onDeleteSelectedSessions} t={t} />
      </SidebarGroupContent>
    </SidebarGroup></SidebarMenuItem>
  );
}

/** Stable scalar props keep unrelated projects idle during streamed session updates and renaming. */
export default memo(SidebarProjectItem);
