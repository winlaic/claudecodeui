import { AppError, errorMessage } from '@/shared/index.js';
import { notificationHistoryService } from '@/modules/notifications/index.js';
import type { AnyRecord, ProviderRuntimeWriter, RealtimeClientConnection } from '@/shared/index.js';

/** Chat gateway separates native input acceptance from transport writes and model execution errors. */
export function createChatInputReceipt(sessionId: string, messageId: string, writer: ProviderRuntimeWriter) {
  const markRead = notificationHistoryService.inputReceipt(writer.userId, sessionId);
  let outcome: 'accepted' | 'refused' | 'unknown' | null = null;
  const emit = (error?: unknown) => writer.send({
    kind: 'chat_input_outcome', id: `input_receipt_${messageId}_${outcome}`, sessionId, messageId, outcome,
    timestamp: new Date().toISOString(), ...(error ? { error: errorMessage(error),
      ...(error instanceof AppError ? { errorCode: error.code, errorDetails: error.details } : {}),
    } : {}),
  });
  const accepted = () => {
    if (outcome === 'accepted' || outcome === 'refused') return;
    outcome = 'accepted'; markRead(); emit();
  };
  const rejected = (error: unknown, mayHaveBeenSubmitted: boolean) => {
    if (outcome === 'accepted' || outcome === 'refused') return;
    const next = mayHaveBeenSubmitted ? 'unknown' : 'refused';
    if (outcome === next) return;
    outcome = next; emit(error);
  };
  return {
    accepted,
    rejected,
    get isAccepted() { return outcome === 'accepted'; },
    attach(options: AnyRecord) {
      for (const key of ['onTurnAccepted', 'onUserInputAccepted']) {
        const previous = options[key];
        options[key] = (...args: unknown[]) => { accepted(); if (typeof previous === 'function') previous(...args); };
      }
      const previous = options.onTurnRejected;
      options.onTurnRejected = (error: unknown, attempted: boolean) => {
        rejected(error, attempted);
        if (typeof previous === 'function') previous(error, attempted);
      };
    },
    // Older adapters confirm through completion; their transport write alone
    // never establishes acceptance. Once accepted, runtime errors remain history.
    writer: { userId: writer.userId, isWebSocketWriter: writer.isWebSocketWriter,
      setSessionId: writer.setSessionId ? (id: string) => writer.setSessionId!(id) : undefined,
      getSessionId: writer.getSessionId ? () => writer.getSessionId!() : undefined,
      updateWebSocket: writer.updateWebSocket ? (connection: RealtimeClientConnection) => writer.updateWebSocket!(connection) : undefined,
      send(raw: unknown) {
        const message = raw as AnyRecord;
        if (outcome !== 'accepted' && (message.kind === 'error' || message.kind === 'complete' && message.success === false)) {
          rejected(message.content ?? message.error ?? 'The native input could not be confirmed.', true);
          if (message.kind === 'error') return;
        }
        writer.send(raw);
      },
    },
    finish() { if (outcome === null) accepted(); },
  };
}
