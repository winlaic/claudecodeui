import { getConnection } from '@/modules/database/connection.js';
import type { AsyncQuestionMessage } from '@/shared/types.js';

/** Providers persist questions and atomically reserve one answer group across tabs and reconnects. */
export const asyncQuestionsDb = {
  list(sessionId: string): AsyncQuestionMessage[] {
    const rows = getConnection().prepare('SELECT payload FROM async_question_messages WHERE session_id = ? ORDER BY rowid').all(sessionId) as Array<{ payload: string }>;
    return rows.map((row) => JSON.parse(row.payload));
  },
  get(sessionId: string, threadId: string, messageId: string): AsyncQuestionMessage | undefined {
    const row = getConnection().prepare('SELECT payload FROM async_question_messages WHERE session_id = ? AND thread_id = ? AND message_id = ?').get(sessionId, threadId, messageId) as { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : undefined;
  },
  record(message: AsyncQuestionMessage): void {
    getConnection().prepare('INSERT OR IGNORE INTO async_question_messages (session_id, message_id, thread_id, payload) VALUES (?, ?, ?, ?)')
      .run(message.sessionId, message.messageId, message.threadId, JSON.stringify(message));
  },
  update(message: AsyncQuestionMessage): AsyncQuestionMessage {
    const next = { ...message, revision: (message.revision ?? 0) + 1 };
    getConnection().prepare('UPDATE async_question_messages SET payload = ? WHERE session_id = ? AND thread_id = ? AND message_id = ?')
      .run(JSON.stringify(next), message.sessionId, message.threadId, message.messageId);
    return next;
  },
  claim(sessionId: string, threadId: string, messageId: string, submissionId: string, answers: string[]): AsyncQuestionMessage | undefined {
    return getConnection().transaction(() => {
      const current = asyncQuestionsDb.get(sessionId, threadId, messageId);
      if (!current || current.status !== 'pending') return undefined;
      const next: AsyncQuestionMessage = { ...current, submissionId, answers, status: 'submitting', error: undefined };
      return asyncQuestionsDb.update(next);
    })();
  },
};
