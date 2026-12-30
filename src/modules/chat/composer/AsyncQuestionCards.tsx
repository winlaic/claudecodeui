import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleHelp, X } from 'lucide-react';

import { api, readApiJson } from '@/shared/api';
import { codexInteractionsStore } from '@/modules/chat/hooks/useCodexInteractions';
import { useQuestionVisibility } from '@/modules/chat/hooks/useQuestionVisibility';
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
  const [visible, setVisible] = useQuestionVisibility(message.sessionId, message.threadId, message.messageId);
  const expansionMode: PendingCardExpansionMode = visible === undefined ? 'auto' : visible ? 'expanded' : 'collapsed';
  // Keep the card and its draft available for retry if the server cannot record the dismissal.
  const [dismissal, setDismissal] = useState<'idle' | 'saving' | 'failed'>('idle');
  const expanded = expansionMode === 'expanded' || (expansionMode === 'auto' && isLatest);
  // A submit remains disabled before its acknowledgement reaches this tab;
  // the backend reservation handles submissions from other tabs as well.
  const [submittedMessage, setSubmittedMessage] = useState<AsyncQuestionMessage | null>(null);
  // Footer navigation and the answer form share one active step, including direct jumps.
  const [selectedStep, setSelectedStep] = useState(0);
  const currentStep = Math.min(selectedStep, Math.max(0, message.questions.length - 1));
  const navigationRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const navigation = navigationRef.current;
    if (!navigation) return;
    const fit = () => {
      const current = navigation.querySelector<HTMLElement>('[aria-current="step"]');
      if (!current) return;
      const bounds = navigation.getBoundingClientRect();
      const button = current.getBoundingClientRect();
      const style = getComputedStyle(navigation);
      const left = bounds.left + navigation.clientLeft + Number.parseFloat(style.paddingLeft);
      const right = bounds.left + navigation.clientLeft + navigation.clientWidth - Number.parseFloat(style.paddingRight);
      if (button.right > right) navigation.scrollLeft += Math.ceil(button.right - right);
      else if (button.left < left) navigation.scrollLeft -= Math.ceil(left - button.left);
    };
    fit();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    observer?.observe(navigation);
    return () => observer?.disconnect();
  }, [currentStep, message.questions.length, expanded]);
  // Restore once per keyed question card; later status updates cannot replace edits.
  const [answers, setAnswers] = useState(() => readAnswers(storageKey, message.answers ?? message.questions.map(() => '')));
  const onChange = useCallback((answers: string[]) => {
    setAnswers(answers);
    // Persist edits only; an untouched tab must not overwrite another tab's newer draft.
    try { localStorage.setItem(storageKey, JSON.stringify(answers)); } catch { /* The mounted form still retains its answers. */ }
  }, [storageKey]);
  const asyncAnswers = useMemo(() => ({ values: answers, onChange }), [answers, onChange]);
  const request = useMemo<PendingPermissionRequest>(() => ({ requestId: message.messageId, toolName: 'AskUserQuestion',
    input: { questions: message.questions.map((question) => ({ question: question.question, options: question.options.map((label) => ({ label })) })) },
  }), [message.messageId, message.questions]);
  const submitting = submittedMessage === message || message.status === 'submitting';
  const busy = submitting || dismissal === 'saving';
  const dismissLabel = message.questions.length > 1
    ? t('asyncQuestions.dismissGroup', { defaultValue: 'Dismiss question group' })
    : t('asyncQuestions.dismiss', { defaultValue: 'Dismiss question' });
  const dismiss = async () => {
    if (busy || !isCurrentSession(message.sessionId)) return;
    setDismissal('saving');
    try {
      const { data } = await readApiJson<{ data: AsyncQuestionMessage }>(await api.providers.dismissAsyncQuestion(
        message.sessionId, message.threadId, message.messageId, message.historyVersion ?? 0,
      ));
      codexInteractionsStore.upsert(data);
      try { localStorage.removeItem(storageKey); } catch { /* The server has already retired this card. */ }
    } catch {
      setDismissal('failed');
    }
  };
  return <LiquidGlass variant="regular" className="pending-interaction-card async-question-card" data-question-id={message.messageId} data-question-thread-id={message.threadId}
    data-expansion-mode={expansionMode} aria-labelledby={titleId}>
    <Collapsible open={expanded}>
    <PendingInteractionCardHeader expanded={expanded} bodyId={bodyId} onToggle={() => setVisible(!expanded)}
      action={<button type="button" className="async-question-card-action async-question-dismiss"
        aria-label={dismissLabel} title={dismissLabel} disabled={busy || !isSessionBound} onClick={dismiss}>
        <X className="h-4 w-4" aria-hidden />
      </button>}
      icon={<CircleHelp className="h-4 w-4 shrink-0 text-primary" aria-hidden />}>
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <p id={titleId} className="min-w-0 flex-1 text-[13px] font-medium leading-5 text-foreground">{message.questions[currentStep]?.question}</p>
      </div>
    </PendingInteractionCardHeader>
    {dismissal === 'failed' && <p role="alert" className="px-3 pb-2 text-xs text-destructive">
      {t('asyncQuestions.dismissFailed', { defaultValue: 'Could not dismiss this card. Please try again.' })}
    </p>}
    <CollapsibleContent id={bodyId} className="async-question-reveal" aria-hidden={!expanded} inert={!expanded}>
    <div className="async-question-card-body">
      <fieldset disabled={busy || !isConnected || !isSessionBound}>
        <AskUserQuestionPanel request={request} agentLabel="Codex" asyncAnswers={asyncAnswers}
          footerNavigation={message.questions.length > 1 && <nav ref={navigationRef} className="question-step-navigation" aria-label={t('asyncQuestions.navigation', { defaultValue: 'Questions' })}>
            {message.questions.map((question, index) => {
              const answered = Boolean(answers[index]?.trim());
              const label = `${t('asyncQuestions.questionNumber', { number: index + 1, defaultValue: `Question ${index + 1}` })}: ${question.question} — ${t(answered ? 'asyncQuestions.answered' : 'asyncQuestions.unanswered', { defaultValue: answered ? 'Answered' : 'Unanswered' })}`;
              return <button key={question.id} type="button" className="question-step-button" aria-label={label} title={label}
                aria-current={index === currentStep ? 'step' : undefined} data-answered={answered}
                onClick={() => setSelectedStep(index)} />;
            })}
          </nav>}
          step={currentStep} onStepChange={setSelectedStep} onDecision={(_id, decision) => {
          if (!decision.allow) return;
          if (busy || !isConnected || !isCurrentSession(message.sessionId)) return;
          setSubmittedMessage(message);
          sendMessage({ type: 'chat.answer-question', sessionId: message.sessionId, questionMessageId: message.messageId,
            submissionId: createClientMessageId(), historyVersion: message.historyVersion ?? 0, answers: (decision.updatedInput as { answers: string[] }).answers });
        }} />
      </fieldset>
      {submitting && <p role="status" className="px-2 py-1 text-xs text-muted-foreground">{t('asyncQuestions.submitting', { defaultValue: 'Checking submission…' })}</p>}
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
