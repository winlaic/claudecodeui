import fs from 'node:fs/promises';

import { asyncQuestionsDb, sessionsDb, sessionStateDb } from '@/modules/database/index.js';
import { notificationHistoryService } from '@/modules/notifications/index.js';
import { AsyncQuestionHistoryRecovery } from '@/modules/providers/services/async-question-history-recovery.service.js';
import type { AsyncQuestionMessage } from '@/shared/index.js';
import { AppError } from '@/shared/index.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';

import type { ThreadItemsListResponse } from '../../../../vendor/codex-app-server-protocol/v2/ThreadItemsListResponse.js';

const listeners = new Set<(message: AsyncQuestionMessage) => void>();

function needsHistoryRecovery(sessionId: string, messages: AsyncQuestionMessage[]): boolean {
  return messages.some((message) => message.status === 'submitting' || (!message.sourceTurnId && message.status !== 'dismissed') || (message.status === 'answered' && !message.answerSourceTurnId))
    || asyncQuestionsDb.list(sessionId).some((message) => message.needsHistoryRebuild);
}

async function reconcileHistory(sessionId: string): Promise<boolean> {
  const version = sessionStateDb.get(sessionId).historyVersion;
  const uncertain = asyncQuestionsService.list(sessionId).filter((message) => message.status === 'submitting');
  const threadId = sessionsDb.getSessionById(sessionId)?.provider_session_id;
  if (!threadId) return false;
  try {
    await codexAppServer.withConnection(async (connection) => {
      const rpc = new CodexProtocolClient(connection);
      let cursor: string | null = null;
      do {
        const page: ThreadItemsListResponse = await rpc.call('thread/items/list', { threadId, cursor, limit: 100, sortDirection: 'asc' });
        for (const { item, turnId } of page.data) {
          if (item.type === 'agentMessage' && item.delivery === 'async' && item.questions?.length) asyncQuestionsService.record(sessionId, threadId, item.id, item.questions, turnId, version);
          if (item.type !== 'userMessage') continue;
          for (const message of uncertain) if (item.clientId === message.submissionId) asyncQuestionsService.settle(message, 'answered');
          for (const part of item.content) if (part.type === 'text') asyncQuestionsService.observeReply(sessionId, part.text, turnId, version);
        }
        cursor = page.nextCursor;
      } while (cursor);
      for (const message of asyncQuestionsDb.list(sessionId)) if (message.needsHistoryRebuild && message.historyVersion === version) asyncQuestionsDb.update({ ...message, needsHistoryRebuild: false });
    });
    return sessionStateDb.get(sessionId).historyVersion === version && sessionsDb.getSessionById(sessionId)?.provider_session_id === threadId;
  } catch { return false; }
}

const historyRecovery = new AsyncQuestionHistoryRecovery(async (sessionId) => {
  const messages = asyncQuestionsService.list(sessionId);
  const session = sessionsDb.getSessionById(sessionId);
  if (!session?.provider_session_id || !needsHistoryRecovery(sessionId, messages)) return null;
  let identity: { mtimeMs: number; size: number } | null = null;
  if (session.jsonl_path) try { identity = await fs.stat(session.jsonl_path); } catch { /* Native receipts remain authoritative when no local file is available. */ }
  return { fingerprint: identity ? JSON.stringify([session.provider_session_id, sessionStateDb.get(sessionId).historyVersion, session.jsonl_path, identity.mtimeMs, identity.size,
    messages.map((message) => [message.messageId, message.status, message.submissionId, message.sourceTurnId, message.answerSourceTurnId, message.needsHistoryRebuild])]) : null };
}, reconcileHistory, (sessionId) => { for (const message of asyncQuestionsService.list(sessionId)) asyncQuestionsService.publish(message); });

/** Providers and the chat gateway persist asynchronous questions and broadcast only committed state. */
export const asyncQuestionsService = {
  /** Session status polling restores unresolved questions without reading transcripts or attaching to native chat streams. */
  listPending(): AsyncQuestionMessage[] {
    const current = new Map<string, { threadId: string | null; historyVersion: number }>();
    return asyncQuestionsDb.listPending().filter(message => {
      if (!current.has(message.sessionId)) {
        current.set(message.sessionId, {
          threadId: sessionsDb.getSessionById(message.sessionId)?.provider_session_id ?? null,
          historyVersion: sessionStateDb.get(message.sessionId).historyVersion,
        });
      }
      const session = current.get(message.sessionId)!;
      return message.threadId === session.threadId && (message.historyVersion ?? 0) === session.historyVersion;
    });
  },
  subscribe(listener: (message: AsyncQuestionMessage) => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  list(sessionId: string): AsyncQuestionMessage[] {
    const threadId = sessionsDb.getSessionById(sessionId)?.provider_session_id;
    const version = sessionStateDb.get(sessionId).historyVersion;
    return asyncQuestionsDb.list(sessionId).filter((message) => message.threadId === threadId && message.status !== 'revoked' && (message.historyVersion ?? 0) === version);
  },
  async refresh(sessionId: string, rebuild = false): Promise<AsyncQuestionMessage[]> {
    const messages = asyncQuestionsService.list(sessionId);
    if (rebuild || needsHistoryRecovery(sessionId, messages)) await reconcileHistory(sessionId);
    return asyncQuestionsService.list(sessionId);
  },
  /** Message pages return persisted questions immediately; repair publishes later changes through the existing stream. */
  refreshInBackground(sessionId: string): void { historyRecovery.schedule(sessionId); },
  observeReply(sessionId: string, content: string, sourceTurnId?: string, historyVersion?: number, unmatched?: (id: string, envelope: string) => void): void {
    const matches = content.matchAll(/<send_user_message_question_reply>([\s\S]*?)<\/send_user_message_question_reply>/g);
    for (const match of matches) {
      if (historyVersion !== undefined && historyVersion !== sessionStateDb.get(sessionId).historyVersion) return;
      let replies: Array<{ questionItemId: string; answer: string }>;
      try { replies = JSON.parse(match[1]); } catch { continue; }
      if (!Array.isArray(replies) || replies.some(reply => typeof reply?.questionItemId !== 'string' || typeof reply.answer !== 'string')) continue;
      const messages = asyncQuestionsService.list(sessionId);
      if (unmatched) {
        const known = new Set(messages.flatMap(message => message.questions.map(question => question.id)));
        for (const reply of replies) if (!known.has(reply.questionItemId)) unmatched(reply.questionItemId, match[0]);
      }
      for (const message of messages) {
        if (message.status === 'dismissed' || (message.status === 'answered' && message.answerSourceTurnId)) continue;
        if (!message.questions.every((question) => replies.some((reply) => reply.questionItemId === question.id && typeof reply.answer === 'string'))) continue;
        const next: AsyncQuestionMessage = { ...message, revision: (message.revision ?? 0) + 1, status: 'answered', answerSourceTurnId: sourceTurnId, answers: message.questions.map((question) => replies.find((reply) => reply.questionItemId === question.id)!.answer), error: undefined };
        asyncQuestionsDb.update(next);
        asyncQuestionsService.publish(next);
      }
    }
  },
  record(sessionId: string, threadId: string, messageId: string, questions: Array<{ title: string; options?: string[] | null }>, sourceTurnId?: string, historyVersion = sessionStateDb.get(sessionId).historyVersion): AsyncQuestionMessage | undefined {
    if (!questions.length || historyVersion !== sessionStateDb.get(sessionId).historyVersion) return;
    asyncQuestionsDb.record({ sessionId, threadId, messageId, createdAt: new Date().toISOString(), status: 'pending', sourceTurnId, historyVersion,
      questions: questions.map((question, index) => ({
        id: JSON.stringify(['request_user_input_async', messageId, index]),
        question: question.title,
        options: question.options ?? [],
      })),
    });
    return asyncQuestionsDb.get(sessionId, threadId, messageId);
  },
  /** Dismiss one non-blocking group without steering, starting a turn or writing a synthetic reply. */
  dismiss(sessionId: string, threadId: string, messageId: string, historyVersion: number): AsyncQuestionMessage {
    const session = sessionsDb.getSessionById(sessionId);
    if (session?.provider !== 'codex' || session.provider_session_id !== threadId || sessionStateDb.get(sessionId).historyVersion !== historyVersion) {
      throw new AppError('The question no longer belongs to this conversation.', { code: 'QUESTION_THREAD_CHANGED', statusCode: 409 });
    }
    const dismissed = asyncQuestionsDb.dismiss(sessionId, threadId, messageId, historyVersion);
    if (!dismissed) throw new AppError('The question is no longer pending.', { code: 'QUESTION_NOT_PENDING', statusCode: 409 });
    asyncQuestionsService.publish(dismissed);
    return dismissed;
  },
  claim(sessionId: string, messageId: string, submissionId: string, answers: unknown, expectedHistoryVersion = 0): AsyncQuestionMessage | undefined {
    const session = sessionsDb.getSessionById(sessionId);
    const current = asyncQuestionsDb.get(sessionId, session?.provider_session_id ?? '', messageId);
    if (!current || current.status === 'revoked' || expectedHistoryVersion !== (current.historyVersion ?? 0) || (current.historyVersion ?? 0) !== sessionStateDb.get(sessionId).historyVersion || session?.provider !== 'codex' || session.provider_session_id !== current.threadId) {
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
    if (!current || current.submissionId !== message.submissionId || current.status === 'answered' || current.status === 'dismissed' || current.status === 'revoked' || current.historyVersion !== message.historyVersion) return;
    const next = { ...current, revision: (current.revision ?? 0) + 1, status, error };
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
    if (message.status === 'answered' || message.status === 'dismissed' || message.status === 'revoked') notificationHistoryService.resolve(`question:${message.sessionId}:${message.messageId}`);
    for (const listener of listeners) listener(message);
  },
};
