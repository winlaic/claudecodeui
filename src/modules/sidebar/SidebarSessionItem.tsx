import { memo, useEffect, useRef } from 'react';
import type { KeyboardEvent, MouseEvent, PointerEvent } from 'react';
import { CheckSquare, Square } from 'lucide-react';
import type { TFunction } from 'i18next';
import { SidebarMenuButton, Spinner } from 'glisse';

import { LLMProviderLogo } from '@/shared/ui';
import { observeAnimationVisibility, appPath, cn } from '@/shared/utils';
import type { LLMProvider, Project, ProjectSession, SessionWithProvider } from '@/shared/types';
import { createSessionViewModel, formatCompactAge } from '@/modules/sidebar/utils/sidebarProjectFormatting';
import SessionOptions from '@/modules/sidebar/SessionOptions';
import { SidebarSessionAgent } from '@/modules/sidebar/SidebarSessionAgent';
import { useSessionRowStatus } from '@/modules/sidebar/hooks/useSessionRowStatus';

type SidebarSessionItemProps = {
  project: Project;
  session: SessionWithProvider;
  selectedSession: ProjectSession | null;
  isProcessing: boolean;
  /** The session's turn has ended but the agents, workflows or commands it launched still run. */
  hasBackgroundWork: boolean;
  /** Legacy workspace membership names unread content; pending questions come from the global status snapshot. */
  needsAttention: boolean;
  failed: boolean;
  currentTime: Date;
  /** Resolved for this row, so a keystroke elsewhere does not invalidate it. */
  isEditing: boolean;
  renameDraft: string;
  onRenameDraftChange: (draft: string) => void;
  onStartEditingSession: (projectId: string, sessionId: string, initialName: string) => void;
  onCancelEditingSession: () => void;
  onSaveEditingSession: (projectName: string, sessionId: string, summary: string, provider: LLMProvider) => void;
  onProjectSelect: (project: Project) => void;
  onSessionSelect: (session: SessionWithProvider, projectName: string) => void;
  onArchiveSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string, sessionTitle: string) => void;
  /** Branches this session into an independent one; absent when its provider cannot. */
  onForkSession?: (session: SessionWithProvider) => void;
  /** This project's list is in bulk-selection mode: the row acts as a checkbox and hides its options. */
  isSelecting: boolean;
  /** Ticked for the pending bulk delete. Resolved by the list, which never ticks a running row. */
  isChecked: boolean;
  /** Takes the owning projectId so this memoized row binds itself without the list making a closure per row. */
  onToggleSessionSelected: (projectId: string, sessionId: string) => void;
  /** Enters project selection from a deliberate hold or the keyboard context-menu key. */
  onStartSelection?: (projectId: string, sessionId: string) => void;
  t: TFunction;
};

/** Rendered by SidebarProjectSessions for one session row, including its rename, copy, fork, archive and delete controls. */
function SidebarSessionItem({
  project,
  session,
  selectedSession,
  isProcessing,
  hasBackgroundWork,
  needsAttention,
  failed,
  currentTime,
  isEditing,
  renameDraft,
  onRenameDraftChange,
  onStartEditingSession,
  onCancelEditingSession,
  onSaveEditingSession,
  onSessionSelect,
  onArchiveSession,
  onDeleteSession,
  onForkSession,
  isSelecting,
  isChecked,
  onToggleSessionSelected,
  onStartSelection,
  t,
}: SidebarSessionItemProps) {
  const sessionView = createSessionViewModel(session, t);
  const isSelected = selectedSession?.id === session.id;
  const compactSessionAge = formatCompactAge(sessionView.sessionTime, currentTime);
  const status = useSessionRowStatus(session.id, needsAttention, failed, t, isProcessing ? 'foreground' : hasBackgroundWork ? 'background' : false);
  // Pointer coordinates cancel a hold during scrolling; the consumed click must never navigate or toggle twice.
  const hold = useRef({ timer: undefined as ReturnType<typeof setTimeout> | undefined, x: 0, y: 0, triggered: false });
  const cancelHold = () => {
    clearTimeout(hold.current.timer);
    hold.current.timer = undefined;
  };
  useEffect(() => () => clearTimeout(hold.current.timer), []);
  const startHold = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || event.isPrimary === false || isSelecting || isEditing || !onStartSelection) return;
    if ((event.target as Element).closest('button:not([data-lg-sidebar-row]), input, [role="menuitem"]')) return;
    cancelHold();
    hold.current = { x: event.clientX, y: event.clientY, triggered: false, timer: undefined };
    hold.current.timer = setTimeout(() => {
      hold.current.triggered = true;
      hold.current.timer = undefined;
      onStartSelection(project.projectId, session.id);
    }, 450);
  };
  const holdHandlers = {
    onPointerDown: startHold,
    onPointerUp: cancelHold,
    onPointerLeave: cancelHold,
    onPointerCancel: cancelHold,
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (Math.hypot(event.clientX - hold.current.x, event.clientY - hold.current.y) > 8) cancelHold();
    },
    onClickCapture: (event: MouseEvent<HTMLElement>) => {
      if (!hold.current.triggered) return;
      hold.current.triggered = false;
      event.preventDefault();
      event.stopPropagation();
    },
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      if (hold.current.triggered) event.preventDefault();
    },
  };

  // A running session cannot be deleted, so it cannot be ticked either; the row
  // still renders, locked, instead of disappearing from the list mid-selection.
  const isSelectable = isSelecting && !isProcessing;
  const toggleSelected = () => {
    onToggleSessionSelected(project.projectId, session.id);
  };
  // Space and Enter tick the row while bulk selection is active.
  const handleSelectionKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!isSelecting && !isEditing && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
      event.preventDefault();
      onStartSelection?.(project.projectId, session.id);
      return;
    }
    if (!isSelectable || (event.key !== ' ' && event.key !== 'Enter')) {
      return;
    }
    event.preventDefault();
    toggleSelected();
  };
  const SelectionIcon = isChecked ? CheckSquare : Square;
  const selectionIcon = isSelecting ? (
    <SelectionIcon
      className={cn(
        'h-4 w-4 flex-shrink-0',
        isChecked ? 'text-primary' : 'text-muted-foreground',
        !isSelectable && 'opacity-40',
      )}
      aria-hidden="true"
    />
  ) : null;

  return (
    <div className="sidebar-session-row group relative" data-session-editing={isEditing} data-session-selecting={isSelecting}>
      <span id={status.statusId} role="status" className="sr-only">{status.statusLabel}</span>

      <div className="sidebar-session-clip">
        <SidebarMenuButton render={<a href={appPath(`/session/${session.id}`)} />} isActive={isSelected}
          {...holdHandlers}
          role={isSelecting ? 'checkbox' : undefined}
          aria-checked={isSelecting ? isChecked : undefined}
          aria-disabled={isSelecting && !isSelectable ? true : undefined}
          aria-describedby={status.statusId}
          data-session-selected={isSelected}
          data-session-checked={isChecked}
          aria-current={isSelected ? 'page' : undefined}
          data-session-status={status.status}
          data-session-working={isProcessing || hasBackgroundWork}
          className="sidebar-session-surface sidebar-session-navigation"
          // Left-click keeps in-app navigation; Ctrl/Cmd/middle-click and the
          // native right-click menu use the href to open a new tab/window.
          // While selecting, every click ticks the row instead.
          onClick={(event) => {
            if (isSelecting) {
              event.preventDefault();
              if (isSelectable) {
                toggleSelected();
              }
              return;
            }
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            if (event.detail > 1) return;
            onSessionSelect(session, project.projectId);
          }}
          onKeyDown={handleSelectionKeyDown}
        >
          <div className="flex w-full min-w-0 items-center gap-2">
            {selectionIcon}
            <span aria-hidden className="sidebar-provider-icon"><LLMProviderLogo provider={session.__provider} /></span>
            <div className="sidebar-session-title min-w-0 flex-1 truncate text-sm text-foreground" title={sessionView.sessionName}
              onDoubleClick={(event) => {
                if (isSelecting || isEditing || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault(); event.stopPropagation();
                onStartEditingSession(project.projectId, session.id, sessionView.sessionName);
              }}>
              {sessionView.sessionName}
            </div>
            <span ref={isProcessing ? observeAnimationVisibility : undefined} className="sidebar-session-indicator">{isProcessing ? <Spinner size="sm" className="sidebar-session-spinner" aria-label={t('tooltips.workingGlow', { defaultValue: 'Agent replying' })} /> : compactSessionAge && (
                  <span className="text-[11px] tabular-nums text-muted-foreground">
                    {compactSessionAge}
                  </span>
                )}</span>
            <span className="sidebar-session-meta sr-only"><SidebarSessionAgent provider={session.__provider} background={hasBackgroundWork} t={t} /></span>
          </div>
        </SidebarMenuButton>
      </div>

      {!isSelecting && (
        <SessionOptions
          className="sidebar-session-options absolute right-2 top-1/2 -translate-y-1/2 transform transition-all duration-200"
          sessionId={session.id}
          sessionName={sessionView.sessionName}
          provider={session.__provider}
          projectId={project.projectId}
          isProcessing={isProcessing}
          isEditing={isEditing}
          renameDraft={renameDraft}
          onRenameDraftChange={onRenameDraftChange}
          onStartEditingSession={onStartEditingSession}
          onCancelEditingSession={onCancelEditingSession}
          onSaveEditingSession={onSaveEditingSession}
          onArchiveSession={onArchiveSession}
          onDeleteSession={onDeleteSession}
          onFork={onForkSession ? () => onForkSession(session) : undefined}
          t={t}
        />
      )}
    </div>
  );
}

/**
 * Memoized: a websocket session delta re-renders the sidebar roughly every
 * 0.5-2s during a run, and a rename keystroke re-renders it per character.
 *
 * SidebarProjectSessions hands every row but the one being renamed a constant
 * draft, and the session objects come from a per-project cache, so the compare
 * succeeds for the rest. See sidebarRowProps.test.tsx.
 */
export default memo(SidebarSessionItem);
