import { useSyncExternalStore } from 'react';

import type { AsyncQuestionMessage } from '@/shared/types';

type SessionInteractions = { historyVersion?: number; turnId: string | null; threadId?: string; questions: AsyncQuestionMessage[] };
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

function preserveCurrent(current: AsyncQuestionMessage | undefined, incoming: AsyncQuestionMessage): boolean {
  if (!current || current.threadId !== incoming.threadId) return false;
  if (current.status === 'dismissed' && incoming.status !== 'dismissed') return true;
  const epoch = (current.historyVersion ?? 0) - (incoming.historyVersion ?? 0);
  if (epoch !== 0) return epoch > 0;
  if ((current.revision ?? 0) > (incoming.revision ?? 0)) return true;
  // Old replay frames have no revision. An explicit retry carries an error or a newer revision.
  return incoming.status !== 'revoked' && (current.status === 'answered' && incoming.status !== 'answered'
    || current.status === 'submitting' && incoming.status === 'pending' && !incoming.error
      && (incoming.revision ?? 0) <= (current.revision ?? 0));
}

/** History and realtime handlers feed native turn preconditions and durable question groups into chat. */
export const codexInteractionsStore = {
  snapshot,
  setHistoryVersion(sessionId: string, historyVersion: number): void {
    const previous = snapshot(sessionId);
    if (historyVersion <= (previous.historyVersion ?? -1)) return;
    // The first HTTP snapshot initializes the history epoch; it cannot invalidate
    // a current turn already restored by the live subscription.
    update(sessionId, { ...previous, historyVersion,
      turnId: previous.historyVersion === undefined ? previous.turnId : null,
      questions: previous.questions.filter((question) => (question.historyVersion ?? 0) >= historyVersion) });
  },
  setTurn(sessionId: string, turnId: string | null, threadId?: string, historyVersion?: number): void {
    // Live turns carry their epoch, so a later HTTP snapshot of that same epoch
    // cannot erase a replacement turn that has already started.
    const previous = snapshot(sessionId);
    if (historyVersion !== undefined && historyVersion < (previous.historyVersion ?? -1)) return;
    const questions = previous.questions.filter(question => (!threadId || question.threadId === threadId)
      && (historyVersion === undefined || (question.historyVersion ?? 0) >= historyVersion));
    update(sessionId, { ...previous, turnId, questions,
      ...(historyVersion !== undefined ? { historyVersion } : {}), ...(threadId ? { threadId } : {}) });
  },
  replaceQuestions(sessionId: string, questions: AsyncQuestionMessage[], threadId?: string): void {
    // A history response can have been sent before a realtime answer ack.
    const previous = snapshot(sessionId);
    if (previous.threadId && threadId && previous.threadId !== threadId) return;
    const merged = questions.filter((question) => (!previous.threadId || question.threadId === previous.threadId) && (question.historyVersion ?? 0) >= (previous.historyVersion ?? 0)).map((question) => {
      const current = previous.questions.find((item) => item.messageId === question.messageId);
      return current && preserveCurrent(current, question) ? current : question;
    });
    const ids = new Set(merged.map((question) => question.messageId));
    update(sessionId, { ...previous, threadId: previous.threadId ?? threadId, questions: [...merged, ...previous.questions.filter((question) => !ids.has(question.messageId))] });
  },
  upsert(question: AsyncQuestionMessage): void {
    const previous = snapshot(question.sessionId);
    if (previous.threadId && question.threadId !== previous.threadId) return;
    if ((question.historyVersion ?? 0) < (previous.historyVersion ?? 0)) return;
    const current = previous.questions.find((item) => item.messageId === question.messageId);
    if (preserveCurrent(current, question)) return;
    update(question.sessionId, { ...previous, historyVersion: Math.max(previous.historyVersion ?? 0, question.historyVersion ?? 0), questions: [...previous.questions.filter((item) => item.messageId !== question.messageId), ...(question.status === 'revoked' ? [] : [question])].sort((a, b) => a.createdAt.localeCompare(b.createdAt)) });
  },
};

/** ChatInterface subscribes to its viewed session, so switching sessions cannot reuse another thread's turn ID or questions. */
export function useCodexInteractions(sessionId: string | null): SessionInteractions {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => snapshot(sessionId));
}
