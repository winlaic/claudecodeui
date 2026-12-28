import { useCallback, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleHelp } from 'lucide-react';

import { Collapsible, CollapsibleContent, LiquidGlass } from '@/shared/ui';
import { AskUserQuestionPanel } from '@/modules/chat/tools/InteractiveRenderers/AskUserQuestionPanel';
import { PendingInteractionCardHeader } from '@/modules/chat/composer/PendingInteractionCardHeader';
import { useChatSessionBinding } from '@/modules/chat/hooks/useChatSessionBinding';
import type { AsyncQuestionMessage, PendingCardExpansionMode, PendingPermissionRequest } from '@/shared/types';
import { createClientMessageId, getLatestAsyncQuestion, getPendingAsyncQuestions } from '@/shared/utils';
import '@/modules/chat/composer/asyncQuestionCards.css';

function readAnswers(key: string, fallback: string[]): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return Array.isArray(saved) && saved.every((answer) => typeof answer === 'string') ? saved : fallback;
  } catch { return fallback; }
}

function QuestionCard({ message, isLatest, sendMessage, isConnected, isSessionBound, isCurrentSession }: {
  message: AsyncQuestionMessage;
  isLatest: boolean;
  sendMessage: (data: Record<string, unknown>) => void;
  isConnected: boolean;
  isSessionBound: boolean;
  isCurrentSession: (sessionId: string) => boolean;
}) {
  const { t } = useTranslation('chat');
  const bodyId = useId();
  const titleId = useId();
  const storageKey = `codex-question-answers:${message.sessionId}:${message.threadId}:${message.messageId}`;
  // Only the disclosure button overrides the latest-question rule.
  const [expansionMode, setExpansionMode] = useState<PendingCardExpansionMode>('auto');
  const expanded = expansionMode === 'expanded' || (expansionMode === 'auto' && isLatest);
  // A submit remains disabled before its acknowledgement reaches this tab;
  // the backend reservation handles submissions from other tabs as well.
  const [submittedMessage, setSubmittedMessage] = useState<AsyncQuestionMessage | null>(null);
  // The outer disclosure owns the question heading while the inner form advances between questions.
  const [activeQuestion, setActiveQuestion] = useState({ question: message.questions[0]?.question ?? '', index: 0, total: message.questions.length });
  const onCurrentQuestionChange = useCallback((question: string, index: number, total: number) => {
    setActiveQuestion(previous => previous.question === question && previous.index === index && previous.total === total
      ? previous : { question, index, total });
  }, []);
  // Restore once per keyed question card; later status updates cannot replace edits.
  const [initial] = useState(() => readAnswers(storageKey, message.answers ?? message.questions.map(() => '')));
  const onChange = useCallback((answers: string[]) => {
    try { localStorage.setItem(storageKey, JSON.stringify(answers)); } catch { /* The mounted form still retains its answers. */ }
  }, [storageKey]);
  const asyncAnswers = useMemo(() => ({ initial, onChange }), [initial, onChange]);
  const request = useMemo<PendingPermissionRequest>(() => ({ requestId: message.messageId, toolName: 'AskUserQuestion',
    input: { questions: message.questions.map((question) => ({ question: question.question, options: question.options.map((label) => ({ label })) })) },
  }), [message.messageId, message.questions]);
  const busy = submittedMessage === message || message.status === 'submitting';
  return <LiquidGlass variant="regular" className="pending-interaction-card async-question-card" data-question-id={message.messageId} data-question-thread-id={message.threadId}
    data-expansion-mode={expansionMode} aria-labelledby={titleId}>
    <Collapsible open={expanded}>
    <PendingInteractionCardHeader expanded={expanded} bodyId={bodyId} onToggle={() => setExpansionMode(expanded ? 'collapsed' : 'expanded')}
      icon={<CircleHelp className="h-4 w-4 shrink-0 text-primary" aria-hidden />}>
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <p id={titleId} className="min-w-0 flex-1 text-[13px] font-medium leading-5 text-foreground">{activeQuestion.question}</p>
        {activeQuestion.total > 1 && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{activeQuestion.index + 1}/{activeQuestion.total}</span>}
      </div>
    </PendingInteractionCardHeader>
    <CollapsibleContent id={bodyId} className="async-question-reveal" aria-hidden={!expanded} inert={!expanded}>
    <div className="async-question-card-body">
      <fieldset disabled={busy || !isConnected || !isSessionBound}>
        <AskUserQuestionPanel request={request} agentLabel="Codex" asyncAnswers={asyncAnswers}
          onCurrentQuestionChange={onCurrentQuestionChange} onDecision={(_id, decision) => {
          if (!decision.allow) return;
          if (busy || !isConnected || !isCurrentSession(message.sessionId)) return;
          setSubmittedMessage(message);
          sendMessage({ type: 'chat.answer-question', sessionId: message.sessionId, questionMessageId: message.messageId,
            submissionId: createClientMessageId(), historyVersion: message.historyVersion ?? 0, answers: (decision.updatedInput as { answers: string[] }).answers });
        }} />
      </fieldset>
      {busy && <p role="status" className="px-2 py-1 text-xs text-muted-foreground">{t('asyncQuestions.submitting', { defaultValue: 'Checking submission…' })}</p>}
      {!isConnected && <p role="alert" className="px-2 py-1 text-xs text-destructive">{t('asyncQuestions.disconnected', { defaultValue: 'Disconnected. Your answers are saved; reconnect before submitting.' })}</p>}
      {!isSessionBound && <p role="alert" className="px-2 py-1 text-xs text-destructive">{t('input.routeSessionUnresolved')}</p>}
      {message.error && <p role="alert" className="px-2 py-1 text-xs text-destructive">{message.error}</p>}
    </div>
    </CollapsibleContent>
    </Collapsible>
  </LiquidGlass>;
}

/** ComposerTranscriptOverlay places these independent question forms in its shared pending-interaction viewport. */
export function AsyncQuestionCards({ questions, sendMessage, boundSessionId, routeSessionId = null, isConnected = true, autoExpandEnabled = true }: {
  questions: AsyncQuestionMessage[];
  sendMessage: (data: Record<string, unknown>) => void;
  boundSessionId: string | null;
  routeSessionId?: string | null;
  isConnected?: boolean;
  /** Blocking approvals take auto-expansion priority; explicit question disclosure remains the user's choice. */
  autoExpandEnabled?: boolean;
}) {
  const { isSessionBound, isCurrentSession } = useChatSessionBinding(routeSessionId, boundSessionId);
  const pending = getPendingAsyncQuestions(questions);
  // The newest pending request owns auto expansion even when explicitly collapsed.
  // History snapshots may arrive unsorted; ties preserve their existing order.
  const latest = getLatestAsyncQuestion(pending);
  return <>{pending.map((message) => (
    <QuestionCard key={`${message.sessionId}:${message.threadId}:${message.messageId}`}
      message={message} isLatest={autoExpandEnabled && message === latest} sendMessage={sendMessage} isConnected={isConnected}
      isSessionBound={isSessionBound && message.sessionId === boundSessionId} isCurrentSession={isCurrentSession} />
  ))}</>;
}
