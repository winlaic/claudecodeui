import type { MouseEvent } from 'react';
import { RotateCw } from 'lucide-react';
import type { TFunction } from 'i18next';

import { appPath, cn } from '@/shared/utils';
import type { ProjectSession, RecentConversationListItem, SessionRowActions, SidebarConversationSelect } from '@/shared/types';
import { formatCompactAge } from '@/modules/sidebar/utils/sidebarProjectFormatting';
import { SidebarSessionAgent } from '@/modules/sidebar/SidebarSessionAgent';
import { useSessionPins } from '@/modules/sidebar/hooks/useSessionPins';
import { useSessionRowStatus } from '@/modules/sidebar/hooks/useSessionRowStatus';
import SessionOptions from '@/modules/sidebar/SessionOptions';

type Props = {
  conversation: RecentConversationListItem;
  selectedSession: ProjectSession | null;
  currentTime: Date;
  sessionActions: SessionRowActions;
  onConversationSelect: SidebarConversationSelect;
  t: TFunction;
};

/** Recent and pinned sidebar lists render the same status material and selection contour as project sessions. */
export default function SidebarConversationItem({ conversation, selectedSession, currentTime, sessionActions, onConversationSelect, t }: Props) {
  const pins = useSessionPins();
  const isSelected = String(selectedSession?.id ?? '') === conversation.sessionId;
  const age = formatCompactAge(conversation.lastActivity, currentTime);
  const background = sessionActions.backgroundSessionIds.has(conversation.sessionId);
  const busy = sessionActions.activeSessions.has(conversation.sessionId);
  const isProcessing = busy && !background;
  const status = useSessionRowStatus(conversation.sessionId, sessionActions.attentionSessionIds.has(conversation.sessionId), sessionActions.failedSessionIds?.has(conversation.sessionId) ?? false, t, isProcessing ? 'foreground' : background ? 'background' : false);
  const rename = sessionActions.activeRename;
  const sessionRename = rename?.target === 'session' && rename.id === conversation.sessionId ? rename : null;
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onConversationSelect(conversation.projectId, conversation.sessionId, conversation.provider);
  };
  return <div className="group relative">
    <span id={status.statusId} role="status" className="sr-only">{status.statusLabel}</span>
    <a href={appPath(`/session/${conversation.sessionId}`)} onClick={handleClick} aria-describedby={status.statusId}
      data-testid="recent-conversation-row" data-session-status={status.status} data-session-working={busy || background}
      data-session-selected={isSelected} aria-current={isSelected ? 'page' : undefined}
      className={cn('sidebar-session-surface flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 pl-5 text-left text-foreground transition-colors',
        pins ? 'pr-[4.5rem]' : 'pr-11')}>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="sidebar-session-title block min-w-0 flex-1 truncate text-[13px] leading-5">{conversation.sessionTitle}</span>
          {isProcessing && <RotateCw className="sidebar-session-spinner h-3.5 w-3.5 flex-shrink-0" aria-label={t('tooltips.workingGlow', { defaultValue: 'Agent replying' })} />}
        </span>
        <span className="sidebar-session-meta mt-1 flex min-w-0 items-center gap-1.5 text-[10px] leading-3 text-muted-foreground">
          <SidebarSessionAgent provider={conversation.provider} background={background} t={t} />
          <span aria-hidden className="shrink-0 text-muted-foreground/40">·</span>
          <span className="truncate">{conversation.projectDisplayName}</span>
          {age && <><span className="flex-shrink-0 text-muted-foreground/40">·</span>
            <time className="flex-shrink-0 tabular-nums" dateTime={conversation.lastActivity ?? undefined}>{age}</time></>}
        </span>
      </span>
    </a>
    <SessionOptions className="absolute inset-y-0 right-2" sessionId={conversation.sessionId} sessionName={conversation.sessionTitle}
      provider={conversation.provider} projectId={conversation.projectId} isProcessing={isProcessing} isEditing={sessionRename !== null}
      renameDraft={sessionRename?.draft ?? ''} onRenameDraftChange={sessionActions.onRenameDraftChange}
      onStartEditingSession={sessionActions.onStartEditingSession} onCancelEditingSession={sessionActions.onCancelEditingSession}
      onSaveEditingSession={sessionActions.onSaveEditingSession} onArchiveSession={sessionActions.onArchiveSession}
      onDeleteSession={sessionActions.onDeleteSession}
      onFork={sessionActions.onForkSession ? () => sessionActions.onForkSession?.({ id: conversation.sessionId,
        summary: conversation.sessionTitle, __provider: conversation.provider, __projectId: conversation.projectId ?? undefined }) : undefined} t={t} />
  </div>;
}
