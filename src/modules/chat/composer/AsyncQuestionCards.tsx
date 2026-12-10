import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AskUserQuestionPanel } from '@/modules/chat/tools/InteractiveRenderers/AskUserQuestionPanel';
import { useChatSessionBinding } from '@/modules/chat/hooks/useChatSessionBinding';
import type { AsyncQuestionMessage, PendingPermissionRequest } from '@/shared/types';
import { createClientMessageId } from '@/shared/utils';

function readAnswers(key: string, fallback: string[]): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return Array.isArray(saved) && saved.every((answer) => typeof answer === 'string') ? saved : fallback;
  } catch { return fallback; }
}

function QuestionCard({ message, sendMessage, isConnected, isSessionBound, isCurrentSession }: {
  message: AsyncQuestionMessage;
  sendMessage: (data: Record<string, unknown>) => void;
  isConnected: boolean;
  isSessionBound: boolean;
  isCurrentSession: (sessionId: string) => boolean;
}) {
  const { t } = useTranslation('chat');
  const storageKey = `codex-question-answers:${message.sessionId}:${message.threadId}:${message.messageId}`;
  // Collapsing preserves the mounted form and its saved answers until the
  // server confirms receipt, including after a page refresh or turn end.
  const [collapsed, setCollapsed] = useState(false);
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
  return <div className="chat-content-width mx-auto mb-2 rounded-xl border border-border bg-card p-2" data-question-id={message.messageId}>
    <button type="button" onClick={() => setCollapsed((value) => !value)} aria-expanded={!collapsed} className="w-full px-2 py-1 text-left text-sm font-medium">
      {t('asyncQuestions.pending', { count: message.questions.length, defaultValue: '{{count}} questions awaiting your answer' })}
      <span className="float-right text-xs text-muted-foreground">{collapsed ? t('asyncQuestions.expand', { defaultValue: 'Expand' }) : t('asyncQuestions.collapse', { defaultValue: 'Collapse' })}</span>
    </button>
    <div hidden={collapsed}>
      <fieldset disabled={busy || !isConnected || !isSessionBound}>
        <AskUserQuestionPanel request={request} agentLabel="Codex" asyncAnswers={asyncAnswers} onDecision={(_id, decision) => {
          if (!decision.allow) { setCollapsed(true); return; }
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
  </div>;
}

/** ChatInterface displays pending questions beside the composer; these cards never change or focus its draft. */
export function AsyncQuestionCards({ questions, sendMessage, boundSessionId, routeSessionId = null, isConnected = true }: {
  questions: AsyncQuestionMessage[];
  sendMessage: (data: Record<string, unknown>) => void;
  boundSessionId: string | null;
  routeSessionId?: string | null;
  isConnected?: boolean;
}) {
  const { isSessionBound, isCurrentSession } = useChatSessionBinding(routeSessionId, boundSessionId);
  return <>{questions.filter((message) => message.status !== 'answered').map((message) => (
    <QuestionCard key={`${message.sessionId}:${message.threadId}:${message.messageId}`}
      message={message} sendMessage={sendMessage} isConnected={isConnected}
      isSessionBound={isSessionBound && message.sessionId === boundSessionId} isCurrentSession={isCurrentSession} />
  ))}</>;
}
