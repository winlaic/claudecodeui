import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, CircleHelp } from 'lucide-react';

import { AsyncQuestionCards } from '@/modules/chat/composer/AsyncQuestionCards';
import { QuestionCardViewport } from '@/modules/chat/composer/QuestionCardViewport';
import type { AsyncQuestionMessage } from '@/shared/types';
import { cn, getLatestAsyncQuestion, getPendingAsyncQuestions } from '@/shared/utils';
import '@/modules/chat/composer/composerTranscriptOverlay.css';

type Props = {
  questions: AsyncQuestionMessage[];
  showJump: boolean;
  onJump: () => void;
  sendMessage: (data: Record<string, unknown>) => void;
  boundSessionId: string | null;
  routeSessionId?: string | null;
  isConnected: boolean;
};

/** ChatInterface overlays questions and transcript actions below the workspace header and composer. */
export function ComposerTranscriptOverlay({ questions, showJump, onJump, sendMessage, boundSessionId, routeSessionId, isConnected }: Props) {
  const { t } = useTranslation('chat');
  const stackId = useId();
  const stackRef = useRef<HTMLDivElement>(null);
  // A conversation-scoped visibility preference never changes individual card disclosure or answers.
  const [questionsHidden, setQuestionsHidden] = useState(false);
  const pending = getPendingAsyncQuestions(questions);
  const pendingCount = pending.reduce((count, question) => count + question.questions.length, 0);
  const latest = getLatestAsyncQuestion(pending);
  const latestMessageId = latest?.messageId;
  const latestThreadId = latest?.threadId;
  useLayoutEffect(() => {
    const container = stackRef.current;
    if (questionsHidden || !container || !latestMessageId) return;
    const card = Array.from(container.querySelectorAll<HTMLElement>('[data-question-id]')).find(element =>
      element.dataset.questionId === latestMessageId && element.dataset.questionThreadId === latestThreadId);
    // Position only this viewport: scrollIntoView could also move the page behind the composer.
    const topInset = Number.parseFloat(getComputedStyle(container).scrollPaddingTop) || 0;
    if (card) container.scrollTop += card.getBoundingClientRect().top - container.getBoundingClientRect().top - container.clientTop - topInset;
  }, [latestMessageId, latestThreadId, questionsHidden]);
  if (!showJump && pendingCount === 0) return null;
  const visibilityLabel = questionsHidden
    ? t('asyncQuestions.showAll', { count: pendingCount, defaultValue: 'Show unanswered questions ({{count}})' })
    : t('asyncQuestions.hideAll', { count: pendingCount, defaultValue: 'Hide unanswered questions ({{count}})' });
  // This grid layer extends behind both measured edges; its controls occupy the clear area above the composer.
  return <div className="composer-transcript-overlay-frame pointer-events-none absolute inset-0 px-2 sm:px-4">
    <div className="composer-transcript-overlay chat-content-width relative mx-auto h-full">
      {pendingCount > 0 && <QuestionCardViewport id={stackId} hidden={questionsHidden} containerRef={stackRef}>
        <AsyncQuestionCards questions={pending} sendMessage={sendMessage} boundSessionId={boundSessionId}
          routeSessionId={routeSessionId} isConnected={isConnected} containerRef={stackRef} />
      </QuestionCardViewport>}
      <div className="composer-transcript-actions pointer-events-none absolute inset-x-0 h-8">
        {showJump && <button type="button" onClick={onJump}
          aria-label={t('input.scrollToBottom', { defaultValue: 'Scroll to bottom' })}
          title={t('input.scrollToBottom', { defaultValue: 'Scroll to bottom' })}
          className="liquid-control transcript-floating-surface pointer-events-auto absolute left-1/2 top-0 flex h-8 w-8 -translate-x-1/2 items-center justify-center rounded-full border text-muted-foreground transition-all duration-200 hover:text-foreground active:scale-95">
          <ArrowDown className="h-4 w-4" aria-hidden />
        </button>}
        {pendingCount > 0 && <button type="button" onClick={() => setQuestionsHidden(hidden => !hidden)}
          aria-label={visibilityLabel} title={visibilityLabel} aria-expanded={!questionsHidden} aria-controls={stackId}
          className={cn('composer-question-toggle liquid-control transcript-floating-surface pointer-events-auto absolute right-0 top-0 flex h-8 min-w-12 items-center justify-center gap-1.5 rounded-full border px-2.5 text-xs font-medium hover:text-foreground',
            questionsHidden ? 'text-muted-foreground' : 'text-primary')}>
          <CircleHelp className="h-4 w-4" aria-hidden />
          <span>{pendingCount}</span>
        </button>}
      </div>
    </div>
  </div>;
}
