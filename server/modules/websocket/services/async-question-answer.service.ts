import { sessionsDb } from '@/modules/database/index.js';
import { asyncQuestionsService } from '@/modules/providers/index.js';
import { chatRunRegistry } from '@/modules/websocket/services/chat-run-registry.service.js';
import type { AnyRecord, AsyncQuestionMessage, ProviderRuntimeGateway } from '@/shared/index.js';
import { AppError, isClientMessageId } from '@/shared/index.js';

/** Chat WebSocket dispatch delegates durable answer admission and turn-race handling to this orchestrator. */
export async function answerAsyncQuestions(
  data: AnyRecord,
  runtime: Pick<ProviderRuntimeGateway, 'getActiveTurnId' | 'steer'>,
  runIdle: (sessionId: string, command: string, options: AnyRecord) => Promise<{ started: boolean; error: string | null }>,
  reportError: (sessionId: string, questionMessageId: string, error: string) => void,
): Promise<void> {
  const sessionId = typeof data.sessionId === 'string' ? data.sessionId : '';
  const messageId = typeof data.questionMessageId === 'string' ? data.questionMessageId : '';
  const session = sessionsDb.getSessionById(sessionId);
  let claimed: AsyncQuestionMessage | undefined;
  try {
    if (session?.provider !== 'codex' || !isClientMessageId(data.submissionId)) {
      throw new Error('A valid Codex session and stable submission ID are required.');
    }
    if (data.historyVersion !== undefined && (!Number.isSafeInteger(data.historyVersion) || data.historyVersion < 0)) throw new Error('Invalid question history version.');
    claimed = asyncQuestionsService.claim(sessionId, messageId, data.submissionId, data.answers, data.historyVersion ?? 0);
    if (!claimed) return;
    const command = asyncQuestionsService.encode(claimed);
    const turnId = runtime.getActiveTurnId?.('codex', sessionId);
    if (turnId) {
      const accepted = await runtime.steer('codex', sessionId, command, { messageId: claimed.submissionId, expectedTurnId: turnId, expectedThreadId: claimed.threadId });
      if (accepted) { asyncQuestionsService.settle(claimed, 'answered'); return; }
      if (runtime.getActiveTurnId?.('codex', sessionId)) {
        asyncQuestionsService.settle(claimed, 'pending', 'The turn changed. Review the conversation before submitting again.');
        return;
      }
    }
    if (chatRunRegistry.getRun(sessionId)?.status === 'running') {
      asyncQuestionsService.settle(claimed, 'pending', 'The turn is starting or finishing. Please retry shortly.');
      return;
    }
    if (sessionsDb.getSessionById(sessionId)?.provider_session_id !== claimed.threadId) {
      asyncQuestionsService.settle(claimed, 'pending', 'The questions no longer belong to this conversation thread.');
      return;
    }
    const message = claimed;
    const result = await runIdle(sessionId, command, {
      messageId: message.submissionId,
      expectedThreadId: message.threadId,
      onTurnAccepted: () => asyncQuestionsService.settle(message, 'answered'),
      onTurnRejected: (error: unknown, submissionAttempted: boolean) => {
        const uncertain = submissionAttempted && error instanceof AppError && ['CODEX_APP_SERVER_TIMEOUT', 'CODEX_APP_SERVER_UNAVAILABLE'].includes(error.code);
        asyncQuestionsService.settle(message, uncertain ? 'submitting' : 'pending', error instanceof Error ? error.message : String(error));
      },
    });
    if (!result.started) asyncQuestionsService.settle(message, 'pending', result.error || 'The turn could not start.');
  } catch (error) {
    const description = error instanceof Error ? error.message : String(error);
    if (claimed) asyncQuestionsService.settle(claimed, error instanceof AppError && error.code === 'STEER_UNKNOWN' ? 'submitting' : 'pending', description);
    else reportError(sessionId, messageId, description);
  }
}
