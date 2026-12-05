import { asyncQuestionsDb, sessionsDb } from '@/modules/database/index.js';
import type { AsyncQuestionMessage,AnyRecord } from '@/shared/types.js';
import { AppError } from '@/shared/utils.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';

const listeners = new Set<(message: AsyncQuestionMessage) => void>();

/** Providers and the chat gateway persist asynchronous questions and broadcast only committed state. */
export const asyncQuestionsService = {
  subscribe(listener: (message: AsyncQuestionMessage) => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  list(sessionId: string): AsyncQuestionMessage[] {
    const threadId = sessionsDb.getSessionById(sessionId)?.provider_session_id;
    return asyncQuestionsDb.list(sessionId).filter((message) => message.threadId === threadId);
  },
  async refresh(sessionId: string): Promise<AsyncQuestionMessage[]> {
    const messages = asyncQuestionsService.list(sessionId);
    const uncertain = messages.filter((message) => message.status === 'submitting');
    if (uncertain.length) {
      try {
        const threadId = sessionsDb.getSessionById(sessionId)?.provider_session_id;
        if (threadId && uncertain.some((message) => message.threadId === threadId)) {
          await codexAppServer.withConnection(async ({ call }) => {
            const result = await call('thread/read', { threadId, includeTurns: true }) as AnyRecord;
            for (const turn of result.thread?.turns ?? []) for (const item of turn.items ?? []) {
              if (item.type === 'userMessage') {
                for (const message of uncertain) if (item.clientId === message['submissionId']) asyncQuestionsService.settle(message, 'answered');
                for (const part of item.content ?? []) if (part.type === 'text') asyncQuestionsService.observeReply(sessionId, part.text);
              }
            }
          });
        }
      } catch { /* A failed read cannot establish non-acceptance. Keep the reservation. */ }
    }
    return asyncQuestionsService.list(sessionId);
  },
  observeReply(sessionId: string, content: string): void {
    const matches = content.matchAll(/<send_user_message_question_reply>([\s\S]*?)<\/send_user_message_question_reply>/g);
    for (const match of matches) {
      let replies: Array<{ questionItemId: string; answer: string }>;
      try { replies = JSON.parse(match[1]); } catch { continue; }
      if (!Array.isArray(replies)) continue;
      for (const message of asyncQuestionsService.list(sessionId)) {
        if (message.status === 'answered') continue;
        if (!message.questions.every((question) => replies.some((reply) => reply.questionItemId === question.id && typeof reply.answer === 'string'))) continue;
        const next: AsyncQuestionMessage = { ...message, status: 'answered', answers: message.questions.map((question) => replies.find((reply) => reply.questionItemId === question.id)!.answer), error: undefined };
        asyncQuestionsDb.update(next);
        asyncQuestionsService.publish(next);
      }
    }
  },
  record(sessionId: string, threadId: string, messageId: string, questions: Array<{ title: string; options?: string[] | null }>): AsyncQuestionMessage | undefined {
    if (!questions.length) return;
    asyncQuestionsDb.record({ sessionId, threadId, messageId, createdAt: new Date().toISOString(), status: 'pending',
      questions: questions.map((question, index) => ({
        id: JSON.stringify(['request_user_input_async', messageId, index]),
        question: question.title,
        options: question.options ?? [],
      })),
    });
    return asyncQuestionsDb.get(sessionId, threadId, messageId);
  },
  claim(sessionId: string, messageId: string, submissionId: string, answers: unknown): AsyncQuestionMessage | undefined {
    const session = sessionsDb.getSessionById(sessionId);
    const current = asyncQuestionsDb.get(sessionId, session?.provider_session_id ?? '', messageId);
    if (!current || session?.provider !== 'codex' || session.provider_session_id !== current.threadId) {
      throw new AppError('The questions no longer belong to this conversation thread.', { code: 'QUESTION_THREAD_CHANGED', statusCode: 409 });
    }
    if (!Array.isArray(answers) || answers.length !== current.questions.length
      || answers.some((answer) => typeof answer !== 'string' || !answer.trim() || answer.length > 100_000)) {
      throw new AppError('Answer every question before submitting.', { code: 'INVALID_ANSWERS', statusCode: 400 });
    }
    const claimed = asyncQuestionsDb.claim(sessionId, current.threadId, messageId, submissionId, answers as string[]);
    asyncQuestionsService.publish(claimed ?? current);
    return claimed;
  },
  settle(message: AsyncQuestionMessage, status: AsyncQuestionMessage['status'], error?: string): void {
    const current = asyncQuestionsDb.get(message.sessionId, message.threadId, message.messageId);
    if (!current || current.submissionId !== message.submissionId || current.status === 'answered') return;
    const next = { ...current, status, error };
    asyncQuestionsDb.update(next);
    asyncQuestionsService.publish(next);
  },
  encode(message: AsyncQuestionMessage): string {
    const replies = message.questions.map((question, index) => {
      // Match 0.172.0's AnsweredQuestion framing budget at a UTF-8 boundary.
      let title = '';
      let bytes = 0;
      for (const character of question.question) {
        bytes += Buffer.byteLength(character);
        if (bytes > 512) break;
        title += character;
      }
      return { answer: message.answers![index], question: title.replace(/[\r\n]/g, ' '), questionItemId: question.id };
    });
    return `<send_user_message_question_reply>\n${JSON.stringify(replies)}\n</send_user_message_question_reply>`;
  },
  publish(message: AsyncQuestionMessage): void {
    for (const listener of listeners) listener(message);
  },
};
