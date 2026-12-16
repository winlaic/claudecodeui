import { useCallback, useId, useMemo, useState } from 'react';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp, CircleHelp } from 'lucide-react';

import { AskUserQuestionPanel } from '@/modules/chat/tools/InteractiveRenderers/AskUserQuestionPanel';
import { useChatSessionBinding } from '@/modules/chat/hooks/useChatSessionBinding';
import type { AsyncQuestionMessage, PendingPermissionRequest } from '@/shared/types';
import { createClientMessageId, getLatestAsyncQuestion, getPendingAsyncQuestions } from '@/shared/utils';
import '@/modules/chat/composer/asyncQuestionCards.css';

type ExpansionMode = 'auto' | 'collapsed' | 'expanded';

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
  const [expansionMode, setExpansionMode] = useState<ExpansionMode>('auto');
  const expanded = expansionMode === 'expanded' || (expansionMode === 'auto' && isLatest);
  // A submit remains disabled before its acknowledgement reaches this tab;
  // the backend reservation handles submissions from other tabs as well.
  const [submittedMessage, setSubmittedMessage] = useState<AsyncQuestionMessage | null>(null);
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
  const disclosureLabel = expanded ? t('asyncQuestions.collapse', { defaultValue: 'Collapse' }) : t('asyncQuestions.expand', { defaultValue: 'Expand' });
  return <section className="async-question-card" data-question-id={message.messageId} data-question-thread-id={message.threadId}
    data-expansion-mode={expansionMode} aria-labelledby={titleId}>
    <header className="async-question-card-header">
      <CircleHelp className="h-4 w-4 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0 flex-1">
        <p id={titleId} className="text-xs font-medium text-foreground">
          {t('asyncQuestions.pending', { count: message.questions.length, defaultValue: '{{count}} questions awaiting your answer' })}
        </p>
        {!expanded && <p className="truncate text-xs text-muted-foreground">{message.questions[0]?.question}</p>}
      </div>
      <button type="button" aria-label={disclosureLabel} title={disclosureLabel} aria-expanded={expanded} aria-controls={bodyId}
        className="async-question-card-action" onClick={() => {
          setExpansionMode(expanded ? 'collapsed' : 'expanded');
        }}>
        {expanded ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronUp className="h-4 w-4" aria-hidden />}
      </button>
    </header>
    <div id={bodyId} hidden={!expanded} className="async-question-card-body">
      <fieldset disabled={busy || !isConnected || !isSessionBound}>
        <AskUserQuestionPanel request={request} agentLabel="Codex" asyncAnswers={asyncAnswers} onDecision={(_id, decision) => {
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
  </section>;
}

/** ComposerTranscriptOverlay hosts pending questions without changing or focusing the composer draft. */
export function AsyncQuestionCards({ questions, sendMessage, boundSessionId, routeSessionId = null, isConnected = true, containerRef }: {
  questions: AsyncQuestionMessage[];
  sendMessage: (data: Record<string, unknown>) => void;
  boundSessionId: string | null;
  routeSessionId?: string | null;
  isConnected?: boolean;
  /** The floating overlay keeps the newest cards reachable within this native scroll container. */
  containerRef?: RefObject<HTMLDivElement | null>;
}) {
  const { isSessionBound, isCurrentSession } = useChatSessionBinding(routeSessionId, boundSessionId);
  const pending = getPendingAsyncQuestions(questions);
  // The newest pending request owns auto expansion even when explicitly collapsed.
  // History snapshots may arrive unsorted; ties preserve their existing order.
  const latest = getLatestAsyncQuestion(pending);
  return <div ref={containerRef} className="async-question-cards"><div className="async-question-cards-content">{pending.map((message) => (
    <QuestionCard key={`${message.sessionId}:${message.threadId}:${message.messageId}`}
      message={message} isLatest={message === latest} sendMessage={sendMessage} isConnected={isConnected}
      isSessionBound={isSessionBound && message.sessionId === boundSessionId} isCurrentSession={isCurrentSession} />
  ))}</div></div>;
}
