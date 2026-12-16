import type { MouseEvent } from 'react';
import type { TFunction } from 'i18next';

import { LLMProviderLogo } from '@/shared/ui';
import { appPath, cn } from '@/shared/utils';
import type { ProjectSession, RecentConversationListItem, SessionRowActions, SidebarConversationSelect } from '@/shared/types';
import { formatCompactAge } from '@/modules/sidebar/utils/sidebarProjectFormatting';
import { useSessionPins } from '@/modules/sidebar/hooks/useSessionPins';
import { useSessionRowGlow } from '@/modules/sidebar/hooks/useSessionRowGlow';
import SessionOptions from '@/modules/sidebar/SessionOptions';

type Props = {
  conversation: RecentConversationListItem;
  selectedSession: ProjectSession | null;
  currentTime: Date;
  sessionActions: SessionRowActions;
  onConversationSelect: SidebarConversationSelect;
  t: TFunction;
};

/** Recent and pinned sidebar lists render one navigation row with the same status glow as project sessions. */
export default function SidebarConversationItem({ conversation, selectedSession, currentTime, sessionActions, onConversationSelect, t }: Props) {
  const pins = useSessionPins();
  const isSelected = String(selectedSession?.id ?? '') === conversation.sessionId;
  const age = formatCompactAge(conversation.lastActivity, currentTime);
  const background = sessionActions.backgroundSessionIds.has(conversation.sessionId);
  const busy = sessionActions.activeSessions.has(conversation.sessionId);
  const isProcessing = busy && !background;
  const glow = useSessionRowGlow(conversation.sessionId, sessionActions.attentionSessionIds.has(conversation.sessionId), busy || background, t);
  const rename = sessionActions.activeRename;
  const sessionRename = rename?.target === 'session' && rename.id === conversation.sessionId ? rename : null;
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onConversationSelect(conversation.projectId, conversation.sessionId, conversation.provider);
  };
  return <div className="group relative">
    <span id={glow.statusId} role="status" className="sr-only">{glow.statusLabel}</span>
    <a href={appPath(`/session/${conversation.sessionId}`)} onClick={handleClick} aria-describedby={glow.statusId}
      data-testid="recent-conversation-row" data-session-glow={glow.color} data-session-working={glow.working}
      className={cn('sidebar-session-glow sidebar-glass-item flex min-w-0 items-center gap-2 rounded-lg bg-muted/40 px-2 py-2 text-left transition-colors',
        pins ? 'pr-[4.5rem]' : 'pr-11', isSelected ? 'bg-primary/10 text-foreground' : 'text-foreground hover:bg-accent/60')}>
      <span className={cn('flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md', isSelected ? 'bg-primary/10' : 'bg-muted/60')}>
        <LLMProviderLogo provider={conversation.provider} className="h-3.5 w-3.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-normal leading-4">{conversation.sessionTitle}</span>
        <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[10px] leading-3 text-muted-foreground">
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
