import type { MouseEvent } from 'react';
import type { TFunction } from 'i18next';
import { SidebarMenuButton, SidebarMenuItem, Spinner } from 'glisse';

import { observeAnimationVisibility, appPath } from '@/shared/utils';
import type { ProjectSession, RecentConversationListItem, SessionRowActions, SidebarConversationSelect } from '@/shared/types';
import { formatCompactAge } from '@/modules/sidebar/utils/sidebarProjectFormatting';
import { LLMProviderLogo } from '@/shared/ui';
import { SidebarSessionAgent } from '@/modules/sidebar/SidebarSessionAgent';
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
  return <SidebarMenuItem className="sidebar-session-row group relative" data-session-editing={sessionRename !== null}>
    <span id={status.statusId} role="status" className="sr-only">{status.statusLabel}</span>
    <div className="sidebar-session-clip">
      <SidebarMenuButton render={<a href={appPath(`/session/${conversation.sessionId}`)} onClick={handleClick} />} isActive={isSelected} aria-describedby={status.statusId}
        data-testid="recent-conversation-row" data-session-status={status.status} data-session-working={busy || background}
        data-session-selected={isSelected} aria-current={isSelected ? 'page' : undefined}
        className="sidebar-session-surface sidebar-session-navigation">
        <span aria-hidden className="sidebar-provider-icon"><LLMProviderLogo provider={conversation.provider} /></span>
        <span className="sidebar-session-title min-w-0 flex-1 truncate text-[13px]">{conversation.sessionTitle}</span>
        <span ref={isProcessing ? observeAnimationVisibility : undefined} className="sidebar-session-indicator">{isProcessing ? <Spinner size="sm" className="sidebar-session-spinner" aria-label={t('tooltips.workingGlow', { defaultValue: 'Agent replying' })} /> : age && (
          <time className="text-[11px] tabular-nums text-muted-foreground" dateTime={conversation.lastActivity ?? undefined}>{age}</time>
        )}</span>
        <span className="sidebar-session-meta sr-only"><SidebarSessionAgent provider={conversation.provider} background={background} t={t} /><span>{conversation.projectDisplayName}</span></span>
      </SidebarMenuButton>
    </div>
    <SessionOptions className="sidebar-session-options absolute inset-y-0 right-2" sessionId={conversation.sessionId} sessionName={conversation.sessionTitle}
      provider={conversation.provider} projectId={conversation.projectId} isProcessing={isProcessing} isEditing={sessionRename !== null}
      renameDraft={sessionRename?.draft ?? ''} onRenameDraftChange={sessionActions.onRenameDraftChange}
      onStartEditingSession={sessionActions.onStartEditingSession} onCancelEditingSession={sessionActions.onCancelEditingSession}
      onSaveEditingSession={sessionActions.onSaveEditingSession} onArchiveSession={sessionActions.onArchiveSession}
      onDeleteSession={sessionActions.onDeleteSession}
      onFork={sessionActions.onForkSession ? () => sessionActions.onForkSession?.({ id: conversation.sessionId,
        summary: conversation.sessionTitle, __provider: conversation.provider, __projectId: conversation.projectId ?? undefined }) : undefined} t={t} />
  </SidebarMenuItem>;
}
