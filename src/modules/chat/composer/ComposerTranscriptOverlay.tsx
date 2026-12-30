import { useId, useLayoutEffect, useRef } from 'react';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, CircleHelp, ShieldAlert } from 'lucide-react';

import { useQuestionVisibility } from '@/modules/chat/hooks/useQuestionVisibility';
import { AsyncQuestionCards } from '@/modules/chat/composer/AsyncQuestionCards';
import { QuestionCardViewport } from '@/modules/chat/composer/QuestionCardViewport';
import { PendingInteractionCards } from '@/modules/chat/composer/PendingInteractionCards';
import PermissionRequestsBanner from '@/modules/chat/composer/PermissionRequestsBanner';
import { getPermissionPanel } from '@/modules/chat/tools/configs/permissionPanelRegistry';
import type { AsyncQuestionMessage } from '@/shared/types';
import { cn, getLatestAsyncQuestion, getPendingAsyncQuestions } from '@/shared/utils';
import { LiquidGlassButton as Button } from '@/shared/ui/LiquidGlass';
import '@/modules/chat/composer/composerTranscriptOverlay.css';

type Props = {
  questions: AsyncQuestionMessage[];
  showJump: boolean;
  onJump: () => void;
  sendMessage: (data: Record<string, unknown>) => void;
  boundSessionId: string | null;
  routeSessionId?: string | null;
  isConnected: boolean;
  permissions?: ComponentProps<typeof PermissionRequestsBanner>;
};

/** ChatInterface shares one display channel for pending questions and tool approvals; each card owns its decision semantics. */
export function ComposerTranscriptOverlay({ questions, showJump, onJump, sendMessage, boundSessionId, routeSessionId, isConnected, permissions }: Props) {
  const { t } = useTranslation('chat');
  const stackId = useId();
  const stackRef = useRef<HTMLDivElement>(null);
  // One conversation-scoped visibility preference leaves every card's disclosure and response untouched.
  const [visible, setVisible] = useQuestionVisibility(boundSessionId ?? routeSessionId ?? null);
  const cardsHidden = visible === false;
  const pending = getPendingAsyncQuestions(questions);
  // Registered input forms stay in the composer; plan approval remains inline in its plan message.
  const approvals = permissions?.pendingPermissionRequests.filter(request => !getPermissionPanel(request.toolName)
    && request.toolName !== 'ExitPlanMode' && request.toolName !== 'exit_plan_mode') ?? [];
  const pendingCount = pending.reduce((count, question) => count + question.questions.length, 0) + approvals.length;
  const latestApprovalId = approvals.at(-1)?.requestId;
  const latest = getLatestAsyncQuestion(pending);
  const latestMessageId = latest?.messageId;
  const latestThreadId = latest?.threadId;
  useLayoutEffect(() => {
    const container = stackRef.current;
    if (cardsHidden || !container || (!latestMessageId && !latestApprovalId)) return;
    const card = Array.from(container.querySelectorAll<HTMLElement>('[data-question-id], [data-permission-id]')).find(element =>
      latestApprovalId ? element.dataset.permissionId === latestApprovalId
        : element.dataset.questionId === latestMessageId && element.dataset.questionThreadId === latestThreadId);
    // Blocking approvals take the initial reading position; scrollIntoView could move the transcript as well.
    const topInset = Number.parseFloat(getComputedStyle(container).scrollPaddingTop) || 0;
    if (card) container.scrollTop += card.getBoundingClientRect().top - container.getBoundingClientRect().top - container.clientTop - topInset;
  }, [latestMessageId, latestThreadId, latestApprovalId, cardsHidden]);
  if (!showJump && pendingCount === 0) return null;
  const visibilityLabel = approvals.length > 0 ? t(cardsHidden ? 'agentPrompts.showPending' : 'agentPrompts.hidePending', {
    count: pendingCount, defaultValue: cardsHidden ? 'Show pending requests ({{count}})' : 'Hide pending requests ({{count}})',
  }) : cardsHidden
    ? t('asyncQuestions.showAll', { count: pendingCount, defaultValue: 'Show unanswered questions ({{count}})' })
    : t('asyncQuestions.hideAll', { count: pendingCount, defaultValue: 'Hide unanswered questions ({{count}})' });
  // This grid layer extends behind both measured edges; its controls occupy the clear area above the composer.
  return <div className="composer-transcript-overlay-frame pointer-events-none absolute inset-0 px-2 sm:px-4">
    <div className="composer-transcript-overlay chat-content-width relative mx-auto h-full">
      {pendingCount > 0 && <QuestionCardViewport id={stackId} hidden={cardsHidden} containerRef={stackRef}>
        <PendingInteractionCards containerRef={stackRef}>
          {permissions && <PermissionRequestsBanner {...permissions} pendingPermissionRequests={[...approvals].reverse()} latestRequestId={latestApprovalId} />}
          <AsyncQuestionCards questions={pending} sendMessage={sendMessage} boundSessionId={boundSessionId}
            routeSessionId={routeSessionId} isConnected={isConnected} autoExpandEnabled={approvals.length === 0} />
        </PendingInteractionCards>
      </QuestionCardViewport>}
      <div className="composer-transcript-actions pointer-events-none absolute inset-x-0 h-8">
        {showJump && <Button type="button" size="md" onClick={onJump}
          aria-label={t('input.scrollToBottom', { defaultValue: 'Scroll to bottom' })}
          title={t('input.scrollToBottom', { defaultValue: 'Scroll to bottom' })}
          className="composer-scroll-bottom-glass pointer-events-auto absolute inset-x-0 top-0 mx-auto"
          icon={<ArrowDown />} />}
        {pendingCount > 0 && <Button type="button" size="md" onClick={() => setVisible(cardsHidden)}
          aria-label={visibilityLabel} title={visibilityLabel} aria-expanded={!cardsHidden} aria-controls={stackId}
          className={cn('composer-question-toggle transcript-floating-surface pointer-events-auto absolute right-0 top-0 min-w-12 px-3 text-xs font-medium',
            cardsHidden ? 'text-muted-foreground' : 'text-primary')}
          icon={approvals.length > 0 ? <ShieldAlert /> : <CircleHelp />}>
          {pendingCount}
        </Button>}
      </div>
    </div>
  </div>;
}
