import { randomUUID } from 'node:crypto';

import { getConnection, sessionsDb, sessionStateDb, sessionForkOperationsDb } from '@/modules/database/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';
import { sessionMetadataService } from '@/modules/providers/services/session-metadata.service.js';
import { broadcastSessionUpserted, broadcastToConnectedClients } from '@/modules/websocket/index.js';
import type { SessionForkOperation, SessionForkOperationRecord } from '@/shared/index.js';
import { AppError, errorMessage } from '@/shared/index.js';

function save(record: SessionForkOperationRecord): SessionForkOperation {
  sessionForkOperationsDb.save(record);
  const operation = record.operation;
  if (operation.status === 'submitting' || operation.status === 'unknown' || operation.needsReconciliation) sessionExecutionService.block(operation.sessionId, operation.operationId, 'fork');
  else sessionExecutionService.unblock(operation.sessionId, operation.operationId, 'fork');
  broadcastToConnectedClients(JSON.stringify({ kind: 'fork_operation', sessionId: operation.sessionId, operation }));
  return operation;
}

async function reconcile(record: SessionForkOperationRecord): Promise<SessionForkOperation> {
  const provider = providerRegistry.resolveProvider(record.provider);
  const outcome = record.receipt ? provider.mutationReceipts?.outcome(record.receipt) ?? 'unknown' : 'not-submitted';
  const pending = outcome === 'pending' || outcome === 'unknown';
  try {
    if (record.native) {
      const native = await provider.sessionMetadata!.read({ nativeSessionId: record.native.providerSessionId, projectPath: record.projectPath });
      getConnection().transaction(() => {
        if (!sessionsDb.getSessionById(record.operation.forkSessionId)) {
          sessionsDb.createForkedSession({ sessionId: record.operation.forkSessionId,
          provider: record.provider, projectPath: record.projectPath, providerSessionId: record.native!.providerSessionId,
          jsonlPath: native.path ?? record.native!.jsonlPath, forkedFromSessionId: record.operation.sessionId,
          customName: record.operation.title, model: record.model, effort: record.effort, permissionMode: record.permissionMode });
          sessionStateDb.update(record.operation.forkSessionId, { historyVersion: 0, nativeTitle: native.title, titleSource: 'manual', nativeArchiveSynced: true });
        }
        record.operation = { ...record.operation, status: 'applied', needsReconciliation: pending || undefined, error: undefined };
        sessionForkOperationsDb.save(record);
      })();
      save(record);
      if (!pending && record.receipt) provider.mutationReceipts?.release(record.receipt);
      await broadcastSessionUpserted(record.operation.forkSessionId);
      return record.operation;
    }
    // The native API has no client operation identifier for fork. Lost responses cannot be correlated by timestamps or titles.
    const unknown = pending || outcome === 'succeeded' || outcome === 'closed';
    return save({ ...record, operation: { ...record.operation, status: unknown ? 'unknown' : 'failed', error: record.operation.error ?? (unknown ? 'The fork response was lost. Inspect native threads before associating a confirmed fork; this request will not be replayed.' : 'The native fork was not submitted.') } });
  } catch (error) { return save({ ...record, operation: { ...record.operation, status: 'unknown', error: errorMessage(error) } }); }
}

/** Sessions facade delegates native fork admission, durable creation identity and app-row recovery here. */
export const sessionForkOperationsService = {
  latest: (sessionId: string) => sessionForkOperationsDb.list(sessionId)[0]?.operation ?? null,
  async execute(sessionId: string, options: { operationId?: string; upToAnchorId?: string; title?: string } = {}): Promise<SessionForkOperation> {
    const operationId = options.operationId ?? randomUUID();
    const existing = sessionForkOperationsDb.get(operationId);
    if (existing) {
      if (existing.operation.sessionId !== sessionId || existing.operation.upToAnchorId !== options.upToAnchorId || (options.title && existing.operation.title !== options.title)) throw new AppError('Fork operation ID belongs to a different request.', { code: 'OPERATION_ID_CONFLICT', statusCode: 409 });
      return existing.operation;
    }
    const lease = sessionExecutionService.acquire(sessionId, 'mutation');
    try {
      const source = sessionsDb.getSessionById(sessionId);
      if (!source?.provider_session_id || !source.jsonl_path) throw new AppError('The source conversation is not ready.', { code: 'FORK_SOURCE_NOT_READY', statusCode: 409 });
      const provider = providerRegistry.resolveProvider(source.provider);
      const reference = { nativeSessionId: source.provider_session_id, projectPath: source.project_path ?? '' };
      const metadata = await provider.sessionMetadata!.read(reference);
      const boundary = await provider.historyOperations?.inspect(reference, options.upToAnchorId);
      if (metadata.active || boundary?.active) throw new AppError('Stop the source turn before forking.', { code: 'SESSION_BUSY', statusCode: 409 });
      let record: SessionForkOperationRecord = { operation: { sessionId, operationId, forkSessionId: randomUUID(), title: options.title?.trim() || `${source.custom_name || 'Session'} (fork)`, upToAnchorId: options.upToAnchorId, status: 'submitting' },
        provider: source.provider as SessionForkOperationRecord['provider'], projectPath: source.project_path ?? '', sourceNativeId: source.provider_session_id,
        sourcePath: metadata.path ?? source.jsonl_path, throughTurnId: options.upToAnchorId ?? boundary?.turnIds.at(-1), model: source.model, effort: source.effort, permissionMode: source.permission_mode ?? null };
      save(record);
      try {
        const native = await provider.fork!.forkSession({ providerSessionId: record.sourceNativeId, jsonlPath: record.sourcePath, projectPath: record.projectPath,
          upToAnchorId: record.throughTurnId, onSubmitted: (receipt) => { record.receipt = receipt; sessionForkOperationsDb.save(record); },
          onCreated: (created) => { record.native = created; sessionForkOperationsDb.save(record); } });
        record.native = native;
      } catch (error) { record = { ...record, operation: { ...record.operation, error: errorMessage(error) } }; }
      const result = await reconcile(record);
      if (result.status === 'applied' && !result.needsReconciliation) {
        // Native naming is a separate journaled write. A title failure cannot cause another fork.
        await sessionMetadataService.rename(result.forkSessionId, result.title).catch((error) => console.error('[ForkOperations] Native naming awaits recovery', errorMessage(error)));
      }
      return result;
    } finally { lease.release(); }
  },
  async recover(sessionId: string, operationId: string): Promise<SessionForkOperation> {
    const record = sessionForkOperationsDb.get(operationId);
    if (!record || record.operation.sessionId !== sessionId) throw new AppError('Fork operation was not found.', { code: 'OPERATION_NOT_FOUND', statusCode: 404 });
    const lease = await sessionExecutionService.acquireSessionWrite(sessionId, operationId, 'fork');
    try { return await reconcile(record); } finally { lease.release(); }
  },
  async associate(sessionId: string, operationId: string, nativeSessionId: string): Promise<SessionForkOperation> {
    const record = sessionForkOperationsDb.get(operationId);
    if (!record || record.operation.sessionId !== sessionId) throw new AppError('Fork operation was not found.', { code: 'OPERATION_NOT_FOUND', statusCode: 404 });
    const lease = await sessionExecutionService.acquireSessionWrite(sessionId, operationId, 'fork');
    try {
      const provider = providerRegistry.resolveProvider(record.provider);
      const outcome = record.receipt ? provider.mutationReceipts?.outcome(record.receipt) : 'not-submitted';
      if (outcome === 'pending' || outcome === 'unknown') throw new AppError('The original native writer must finish before associating its fork.', { code: 'FORK_REQUEST_STILL_RUNNING', statusCode: 409 });
      const native = await provider.sessionMetadata!.read({ nativeSessionId, projectPath: record.projectPath });
      if (native.forkedFromId !== record.sourceNativeId || !native.path) throw new AppError('The selected native thread is not a fork of this source.', { code: 'FORK_SOURCE_MISMATCH', statusCode: 409 });
      const owner = sessionsDb.getSessionByProviderSessionId(nativeSessionId);
      if (owner && owner.session_id !== nativeSessionId && owner.session_id !== record.operation.forkSessionId) throw new AppError('This native fork already belongs to another application conversation.', { code: 'FORK_OWNER_CONFLICT', statusCode: 409 });
      record.native = { providerSessionId: nativeSessionId, jsonlPath: native.path }; sessionForkOperationsDb.save(record);
      return await reconcile(record);
    } finally { lease.release(); }
  },
  restorePending(): void { for (const record of sessionForkOperationsDb.pending()) sessionExecutionService.block(record.operation.sessionId, record.operation.operationId, 'fork'); },
};
