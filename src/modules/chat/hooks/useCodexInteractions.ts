import { useSyncExternalStore } from 'react';

import type { AsyncQuestionMessage } from '@/shared/types';

type SessionInteractions = { turnId: string | null; threadId?: string; questions: AsyncQuestionMessage[] };
const EMPTY: SessionInteractions = { turnId: null, questions: [] };
// The shared session snapshot lets history and realtime update every mounted
// view without overwriting composer drafts or stealing keyboard focus.
const sessions = new Map<string, SessionInteractions>();
const listeners = new Set<() => void>();
const snapshot = (sessionId: string | null) => sessionId ? sessions.get(sessionId) ?? EMPTY : EMPTY;
function update(sessionId: string, next: SessionInteractions): void {
  sessions.set(sessionId, next);
  for (const listener of listeners) listener();
}

/** History and realtime handlers feed native turn preconditions and durable question groups into chat. */
export const codexInteractionsStore = {
  snapshot,
  setTurn(sessionId: string, turnId: string | null, threadId?: string): void {
    const previous = snapshot(sessionId);
    update(sessionId, { ...previous, turnId, ...(threadId ? { threadId, questions: previous.questions.filter((question) => question.threadId === threadId) } : {}) });
  },
  replaceQuestions(sessionId: string, questions: AsyncQuestionMessage[], threadId?: string): void {
    // A history response can have been sent before a realtime answer ack.
    const previous = snapshot(sessionId);
    if (previous.threadId && threadId && previous.threadId !== threadId) return;
    const merged = questions.filter((question) => !previous.threadId || question.threadId === previous.threadId).map((question) => {
      const current = previous.questions.find((item) => item.messageId === question.messageId);
      if (current && (current.revision ?? 0) > (question.revision ?? 0)) return current;
      if (current?.status === 'retired') return current;
      if (question.status === 'retired') return question;
      return current?.status === 'answered' ? current : question;
    });
    const ids = new Set(merged.map((question) => question.messageId));
    update(sessionId, { ...previous, threadId: previous.threadId ?? threadId, questions: [...merged, ...previous.questions.filter((question) => !ids.has(question.messageId))] });
  },
  upsert(question: AsyncQuestionMessage): void {
    const previous = snapshot(question.sessionId);
    if (previous.threadId && question.threadId !== previous.threadId) return;
    const current = previous.questions.find((item) => item.messageId === question.messageId);
    // Subscribe sends the current state before replaying older run events.
    // A newer pending revision is a real rejection and must allow retry.
    if ((current?.revision ?? 0) > (question.revision ?? 0)) return;
    if (current?.status === 'retired') return;
    if (current?.status === 'answered' && question.status !== 'retired' && question.status !== 'answered') return;
    update(question.sessionId, { ...previous, questions: [...previous.questions.filter((item) => item.messageId !== question.messageId), question].sort((a, b) => a.createdAt.localeCompare(b.createdAt)) });
  },
};

/** ChatInterface subscribes to its viewed session, so switching sessions cannot reuse another thread's turn ID or questions. */
export function useCodexInteractions(sessionId: string | null): SessionInteractions {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => snapshot(sessionId));
}
