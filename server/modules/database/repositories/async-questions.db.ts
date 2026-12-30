import { getConnection } from '@/modules/database/connection.js';
import type { AsyncQuestionMessage } from '@/shared/types.js';

/** Providers persist questions and atomically reserve one answer group across tabs and reconnects. */
export const asyncQuestionsDb = {
  /** The providers module filters these unresolved candidates against each session's current native thread and history epoch. */
  listPending(): AsyncQuestionMessage[] {
    const rows = getConnection().prepare("SELECT payload FROM async_question_messages WHERE json_extract(payload, '$.status') IN ('pending', 'submitting')").all() as Array<{ payload: string }>;
    return rows.map(row => JSON.parse(row.payload));
  },
  list(sessionId: string): AsyncQuestionMessage[] {
    const rows = getConnection().prepare('SELECT payload FROM async_question_messages WHERE session_id = ? ORDER BY rowid').all(sessionId) as Array<{ payload: string }>;
    return rows.map((row) => JSON.parse(row.payload));
  },
  get(sessionId: string, threadId: string, messageId: string): AsyncQuestionMessage | undefined {
    const row = getConnection().prepare('SELECT payload FROM async_question_messages WHERE session_id = ? AND thread_id = ? AND message_id = ?').get(sessionId, threadId, messageId) as { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : undefined;
  },
  record(message: AsyncQuestionMessage): void {
    const existing = asyncQuestionsDb.get(message.sessionId, message.threadId, message.messageId);
    if (existing?.status === 'dismissed') return;
    if (existing && existing.historyVersion === message.historyVersion && message.sourceTurnId && !existing.sourceTurnId) {
      asyncQuestionsDb.update({ ...existing, sourceTurnId: message.sourceTurnId, status: existing.status === 'revoked' ? 'pending' : existing.status }); return;
    }
    if (existing && (existing.historyVersion ?? 0) < (message.historyVersion ?? 0)) { asyncQuestionsDb.update(message); return; }
    getConnection().prepare('INSERT OR IGNORE INTO async_question_messages (session_id, message_id, thread_id, payload) VALUES (?, ?, ?, ?)')
      .run(message.sessionId, message.messageId, message.threadId, JSON.stringify(message));
  },
  update(message: AsyncQuestionMessage): void {
    getConnection().prepare('UPDATE async_question_messages SET payload = ? WHERE session_id = ? AND thread_id = ? AND message_id = ?')
      .run(JSON.stringify(message), message.sessionId, message.threadId, message.messageId);
  },
  /** Serialize dismissal with answer claims. A retry returns the persisted dismissal unchanged. */
  dismiss(sessionId: string, threadId: string, messageId: string, historyVersion: number): AsyncQuestionMessage | undefined {
    return getConnection().transaction(() => {
      const current = asyncQuestionsDb.get(sessionId, threadId, messageId);
      if (!current || (current.historyVersion ?? 0) !== historyVersion) return undefined;
      if (current.status === 'dismissed') return current;
      if (current.status !== 'pending') return undefined;
      const next: AsyncQuestionMessage = { ...current, status: 'dismissed', revision: (current.revision ?? 0) + 1,
        answers: undefined, submissionId: undefined, error: undefined, needsHistoryRebuild: false };
      asyncQuestionsDb.update(next);
      return next;
    })();
  },
  claim(sessionId: string, threadId: string, messageId: string, submissionId: string, answers: string[]): AsyncQuestionMessage | undefined {
    return getConnection().transaction(() => {
      const current = asyncQuestionsDb.get(sessionId, threadId, messageId);
      if (!current || current.status !== 'pending') return undefined;
      const next: AsyncQuestionMessage = { ...current, revision: (current.revision ?? 0) + 1, submissionId, answers, status: 'submitting', error: undefined };
      asyncQuestionsDb.update(next);
      return next;
    })();
  },
};
