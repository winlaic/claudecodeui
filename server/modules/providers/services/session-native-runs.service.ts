import { sessionsDb, sessionStateDb, sessionNativeRunOperationsDb } from '@/modules/database/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { providerRuntimeService } from '@/modules/providers/services/provider-runtime.service.js';
import { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';
import { chatRunRegistry, broadcastToConnectedClients } from '@/modules/websocket/index.js';
import type { LLMProvider, SessionNativeRunOperation, SessionNativeRunRecord, ProviderNativeRunRequest } from '@/shared/index.js';
import { AppError, errorMessage } from '@/shared/index.js';

function save(record: SessionNativeRunRecord): SessionNativeRunOperation {
  sessionNativeRunOperationsDb.save(record);
  const operation = record.operation;
  if (operation.status === 'submitting' || operation.status === 'unknown' || operation.needsReconciliation) sessionExecutionService.block(operation.sessionId, operation.operationId, 'native-run');
  else sessionExecutionService.unblock(operation.sessionId, operation.operationId, 'native-run');
  broadcastToConnectedClients(JSON.stringify({ kind: 'native_run_operation', sessionId: operation.sessionId, sourceSessionId: record.sourceSessionId, operation }));
  return operation;
}

async function reconcile(record: SessionNativeRunRecord): Promise<SessionNativeRunOperation> {
  const session = sessionsDb.getSessionById(record.operation.sessionId);
  if (!session) throw new AppError('Session was not found.', { code: 'SESSION_NOT_FOUND', statusCode: 404 });
  const provider = providerRegistry.resolveProvider(session.provider);
  const outcome = record.receipt ? provider.mutationReceipts?.outcome(record.receipt) ?? 'unknown' : 'not-submitted';
  const pending = outcome === 'pending' || outcome === 'unknown';
  try {
    const turn = record.operation.turnId ? await provider.sessionRuns!.readTurn({ nativeSessionId: record.nativeSessionId, projectPath: session.project_path ?? '' }, record.operation.turnId) : null;
    if (turn) {
      const status = turn.status === 'inProgress' ? 'running' : turn.status;
      const result = save({ ...record, operation: { ...record.operation, status, needsReconciliation: pending || undefined, error: turn.error } });
      if (!pending && record.receipt) provider.mutationReceipts?.release(record.receipt);
      return result;
    }
    const unknown = pending || outcome === 'succeeded' || outcome === 'closed';
    return save({ ...record, operation: { ...record.operation, status: unknown ? 'unknown' : 'failed', error: record.operation.error ?? (unknown ? 'The native run needs acceptance reconciliation. This request will not be repeated.' : 'The native request was not accepted.') } });
  } catch (error) { return save({ ...record, operation: { ...record.operation, status: 'unknown', error: errorMessage(error) } }); }
}

/** Native run routes reuse provider execution and durable receipts for compaction and inline review. */
export const sessionNativeRunsService = {
  latest: (sessionId: string) => sessionNativeRunOperationsDb.latest(sessionId)?.operation ?? null,
  async start(sessionId: string, operationId: string, request: Exclude<ProviderNativeRunRequest, { kind: 'queue' }>, historyVersion: number, userId: string | number | null, sourceSessionId?: string, startupSettings?: SessionNativeRunRecord['startupSettings']): Promise<SessionNativeRunOperation> {
    const existing = sessionNativeRunOperationsDb.get(operationId);
    if (existing) {
      if (existing.operation.sessionId !== sessionId || JSON.stringify(existing.operation.request) !== JSON.stringify(request)) throw new AppError('Native operation ID belongs to a different request.', { code: 'OPERATION_ID_CONFLICT', statusCode: 409 });
      return existing.operation;
    }
    const lease = sessionExecutionService.acquire(sessionId, 'run'); let transferred = false;
    try {
      const session = sessionsDb.getSessionById(sessionId);
      if (!session) throw new AppError('Native session is not ready.', { code: 'SESSION_NOT_READY', statusCode: 409 });
      const provider = providerRegistry.resolveProvider(session.provider);
      if (!provider.sessionRuns || !provider.runtime.runSessionOperation) throw new AppError('Native model operations are unavailable.', { code: 'NATIVE_RUN_UNAVAILABLE', statusCode: 409 });
      if (sessionStateDb.get(sessionId).historyVersion !== historyVersion) throw new AppError('History changed. Reload before starting this operation.', { code: 'HISTORY_VERSION_CHANGED', statusCode: 409 });
      const reference = { nativeSessionId: session.provider_session_id ?? '', projectPath: session.project_path ?? '' };
      const native = session.provider_session_id ? await provider.sessionMetadata!.read(reference) : null;
      const activities = native ? await provider.sessionActivities?.read(reference) ?? [] : [];
      if (native && (activities.some((activity) => activity.status === 'running') || native.active || native.archived || native.historyMode !== 'paginated' || (await provider.sessionQueue?.list(reference) ?? []).length)) throw new AppError('Use an idle, migrated conversation without pending native inputs.', { code: native?.historyMode === 'legacy' ? 'REQUIRES_NATIVE_MIGRATION' : 'SESSION_BUSY', statusCode: 409 });
      let record: SessionNativeRunRecord = { nativeSessionId: session.provider_session_id ?? '', sourceSessionId, startupSettings, operation: { sessionId, operationId, request, historyVersion, status: 'submitting' } };
      const run = chatRunRegistry.startRun({ appSessionId: sessionId, provider: session.provider as LLMProvider, providerSessionId: session.provider_session_id, connection: null, userId, onStopConfirmed: () => lease.release() });
      if (!run) throw new AppError('A run is already active.', { code: 'SESSION_BUSY', statusCode: 409 });
      save(record);
      const task = async () => {
        try {
          await providerRuntimeService.runSessionOperation(session.provider as LLMProvider, request, { sessionId, cwd: session.project_path, permissionMode: session.permission_mode, model: session.model, effort: session.effort, nativeStartupSettings: startupSettings,
            onInputSubmitted: (receipt: NonNullable<SessionNativeRunRecord['receipt']>) => { record.receipt = receipt; record.nativeSessionId = sessionsDb.getSessionById(sessionId)?.provider_session_id ?? record.nativeSessionId; sessionNativeRunOperationsDb.save(record); },
            onTurnAccepted: (turnId: string) => { record.nativeSessionId = sessionsDb.getSessionById(sessionId)?.provider_session_id ?? record.nativeSessionId; record.operation = { ...record.operation, turnId, status: 'running' }; save(record); },
            onTurnRejected: (error: unknown) => { record.operation = { ...record.operation, error: errorMessage(error) }; sessionNativeRunOperationsDb.save(record); },
          }, run.writer, lease);
        } catch (error) { record.operation = { ...record.operation, error: errorMessage(error) }; sessionNativeRunOperationsDb.save(record); }
        finally {
          try { await reconcile(record); }
          finally { chatRunRegistry.completeRunIfCurrent(run, { exitCode: 1 }); lease.release(); }
        }
      };
      transferred = true;
      void Promise.resolve().then(task).catch((error) => console.error('[NativeRuns] Outcome recovery failed', errorMessage(error)));
      return record.operation;
    } finally { if (!transferred) lease.release(); }
  },
  async recover(sessionId: string, operationId: string): Promise<SessionNativeRunOperation> {
    const record = sessionNativeRunOperationsDb.get(operationId);
    if (!record || record.operation.sessionId !== sessionId && record.sourceSessionId !== sessionId) throw new AppError('Native operation was not found.', { code: 'OPERATION_NOT_FOUND', statusCode: 404 });
    const lease = await sessionExecutionService.acquireSessionWrite(record.operation.sessionId, operationId, 'native-run');
    try { return await reconcile(record); } finally { lease.release(); }
  },
  restorePending(): void { for (const record of sessionNativeRunOperationsDb.pending()) sessionExecutionService.block(record.operation.sessionId, record.operation.operationId, 'native-run'); },
};
