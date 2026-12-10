import { sessionsDb, sessionQueueOperationsDb } from '@/modules/database/index.js';
import { providerRuntimeService } from '@/modules/providers/services/provider-runtime.service.js';
import { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';
import { sessionQueueService } from '@/modules/providers/services/session-queue.service.js';
import { sessionMetadataService } from '@/modules/providers/services/session-metadata.service.js';
import { chatRunRegistry,broadcastToConnectedClients } from '@/modules/websocket/index.js';
import type { LLMProvider, SessionQueueOperation } from '@/shared/index.js';
import { AppError, errorMessage } from '@/shared/index.js';

const checking = new Set<string>();
let stopIdle: (() => void) | undefined;
let poll: ReturnType<typeof setInterval> | undefined;

async function refreshSnapshot(sessionId: string): Promise<void> {
  if (checking.has(sessionId) || sessionExecutionService.isBusy(sessionId)) return;
  checking.add(sessionId);
  try {
    const native = await sessionMetadataService.read(sessionId);
    if (!native || native.active || native.archived) return;
    const { queuedInputs } = await sessionQueueService.list(sessionId);
    broadcastToConnectedClients(JSON.stringify({ kind: 'session_queue', sessionId, queuedInputs }));
  } catch (error) {
    // A temporarily unavailable session will be read again at the next idle event.
    if (!(error instanceof AppError && ['SESSION_BUSY', 'QUEUE_SUBMISSION_UNRESOLVED', 'HISTORY_OPERATION_UNRESOLVED'].includes(error.code))) console.error('[NativeQueue] Snapshot recovery failed', { sessionId, error: errorMessage(error) });
  } finally { checking.delete(sessionId); }
}

/** Queue routes expose explicit starts; startup only recovers snapshots because the native engine owns automatic dispatch. */
export const sessionQueueRunsService = {
  async start(sessionId: string, operationId: string, queuedInputId: string, userId: string | number | null): Promise<SessionQueueOperation> {
    const existing = sessionQueueOperationsDb.get(operationId)?.operation;
    if (existing) {
      if (existing.sessionId !== sessionId || existing.kind !== 'start' || existing.queuedInputId !== queuedInputId) throw new AppError('Operation ID belongs to another queue start.', { code: 'OPERATION_ID_CONFLICT', statusCode: 409 });
      return existing;
    }
    const session = sessionsDb.getSessionById(sessionId);
    if (!session) throw new AppError('Session was not found.', { code: 'SESSION_NOT_FOUND', statusCode: 404 });
    const lease = sessionExecutionService.acquire(sessionId, 'run');
    let transferred = false;
    try {
      const native = await sessionMetadataService.read(sessionId);
      if (!native || native.active || native.archived) throw new AppError('The native session is not idle and available.', { code: 'SESSION_BUSY', statusCode: 409 });
      const operation = await sessionQueueService.prepareStart(sessionId, operationId, queuedInputId);
      const run = chatRunRegistry.startRun({ appSessionId: sessionId, provider: session.provider as LLMProvider, providerSessionId: session.provider_session_id, userId, connection: null, onStopConfirmed: () => lease.release() });
      if (!run) { await sessionQueueService.settleStart(operationId); throw new AppError('A run is already active.', { code: 'SESSION_BUSY', statusCode: 409 }); }
      const task = async () => {
        try {
          await providerRuntimeService.runSessionOperation(session.provider as LLMProvider, { kind: 'queue', queuedInputId }, {
            sessionId, messageId: operation.clientId,
            onInputSubmitted: (receipt: Parameters<typeof sessionQueueService.recordStartReceipt>[1]) => sessionQueueService.recordStartReceipt(operation, receipt),
            onTurnRejected: (error: unknown) => sessionQueueService.rejectStart(operationId, error),
            onTurnAccepted: () => { void sessionQueueService.settleStart(operationId).catch((error) => console.error('[NativeQueue] Receipt read failed', error)); },
          }, run.writer, lease);
        } catch (error) { console.error('[NativeQueue] Run failed', { sessionId, error: errorMessage(error) }); }
        finally {
          chatRunRegistry.completeRunIfCurrent(run, { exitCode: 1 });
          try { await sessionQueueService.settleStart(operationId); }
          finally { lease.release(); }
        }
      };
      // HTTP acknowledges the durable intent immediately; native acceptance arrives through its separate receipt.
      transferred = true;
      void Promise.resolve().then(task).catch((error) => console.error('[NativeQueue] Settlement failed', { sessionId, error: errorMessage(error) }));
      return operation;
    } finally { if (!transferred) lease.release(); }
  },
  startObservation(): void {
    if (stopIdle) return;
    console.log('[NativeQueue] Starting native pending-input snapshot recovery');
    sessionQueueService.restorePending();
    stopIdle = sessionExecutionService.onIdle((sessionId) => { const session = sessionsDb.getSessionById(sessionId); if (session?.provider === 'codex' && session.provider_session_id) void refreshSnapshot(sessionId); });
    const scan = async () => {
      // Sequence native reads through the shared connection; one failed session cannot stop recovery of others.
      for (const session of sessionsDb.getAllSessions()) if (session.provider === 'codex' && session.provider_session_id && !session.isArchived) await refreshSnapshot(session.session_id);
    };
    void scan().catch((error) => console.error('[NativeQueue] Recovery scan failed', error));
    poll = setInterval(() => { void scan().catch((error) => console.error('[NativeQueue] Scan failed', error)); }, 30_000);
    poll.unref();
  },
  stopObservation(): void { stopIdle?.(); stopIdle = undefined; if (poll) clearInterval(poll); poll = undefined; },
};
