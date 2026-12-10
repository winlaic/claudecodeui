import { randomUUID } from 'node:crypto';

import { getConnection, sessionsDb, sessionStateDb, sessionMetadataOperationsDb } from '@/modules/database/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { providerRuntimeService } from '@/modules/providers/services/provider-runtime.service.js';
import { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';
import { sessionMetadataMirrorService } from '@/modules/providers/services/session-metadata-mirror.service.js';
import { broadcastToConnectedClients, broadcastSessionUpserted } from '@/modules/websocket/index.js';
import type { ProviderSessionMetadata, ProviderSessionSettings, ProviderSubmissionReceipt, SessionMetadataOperation, SessionExecutionLease } from '@/shared/index.js';
import { AppError, errorMessage } from '@/shared/index.js';

type MetadataRequest = Omit<SessionMetadataOperation, 'operationId' | 'status' | 'needsReconciliation' | 'error'> & { operationId?: string; nativeSessionId?: string };

function existingRequest(request: MetadataRequest, operationId: string): SessionMetadataOperation | undefined {
  const record = sessionMetadataOperationsDb.get(operationId);
  if (!record) return;
  const operation = record.operation;
  if (operation.sessionId !== request.sessionId || operation.kind !== request.kind || operation.title !== request.title
    || operation.origin !== request.origin || operation.historyVersion !== request.historyVersion
    || (request.nativeSessionId && record.before.nativeSessionId !== request.nativeSessionId)
    || JSON.stringify(operation.settings) !== JSON.stringify(request.settings)) throw new AppError('Metadata operation ID belongs to another request.', { code: 'OPERATION_ID_CONFLICT', statusCode: 409 });
  return operation;
}

function resolve(sessionId: string) {
  const session = sessionsDb.getSessionById(sessionId);
  if (!session) throw new AppError('Session was not found.', { code: 'SESSION_NOT_FOUND', statusCode: 404 });
  const provider = providerRegistry.resolveProvider(session.provider);
  if (!provider.sessionMetadata || !session.provider_session_id) throw new AppError('Native metadata is unavailable.', { code: 'METADATA_UNAVAILABLE', statusCode: 409 });
  return { provider, reference: { nativeSessionId: session.provider_session_id, projectPath: session.project_path ?? '' } };
}
function publish(operation: SessionMetadataOperation): void {
  if (operation.status === 'submitting' || operation.status === 'unknown' || operation.needsReconciliation) sessionExecutionService.block(operation.sessionId, operation.operationId, 'metadata');
  else sessionExecutionService.unblock(operation.sessionId, operation.operationId, 'metadata');
  broadcastToConnectedClients(JSON.stringify({ kind: 'metadata_operation', sessionId: operation.sessionId, operation }));
}
function save(operation: SessionMetadataOperation): SessionMetadataOperation { sessionMetadataOperationsDb.save(operation); publish(operation); return operation; }
function matchesSettings(actual: ProviderSessionSettings, expected: ProviderSessionSettings): boolean {
  return Object.entries(expected).every(([key, value]) => value === undefined || ((key === 'model' || key === 'permissions') && value === null) || actual[key as keyof ProviderSessionSettings] === value);
}
function matches(operation: SessionMetadataOperation, native: ProviderSessionMetadata): boolean {
  if (operation.kind === 'rename') return native.title === operation.title;
  if (operation.kind === 'archive') return native.archived;
  if (operation.kind === 'restore') return !native.archived;
  return operation.kind === 'settings' && matchesSettings(native.settings, operation.settings!);
}

async function reconcile(operation: SessionMetadataOperation): Promise<SessionMetadataOperation> {
  const { provider, reference } = resolve(operation.sessionId);
  const stored = sessionMetadataOperationsDb.get(operation.operationId)!;
  reference.nativeSessionId = stored.before.nativeSessionId;
  const outcome = stored.receipt ? provider.mutationReceipts?.outcome(stored.receipt) ?? 'unknown' : 'not-submitted';
  const pending = outcome === 'pending' || outcome === 'unknown';
  try {
    const deleted = operation.kind === 'delete' && !await provider.sessionMetadata!.exists(reference);
    const native = deleted ? null : await provider.sessionMetadata!.read(reference);
    const applied = deleted ? stored.existed || outcome === 'succeeded' : Boolean(native && matches(operation, native));
    if (applied || outcome === 'succeeded') {
      const next: SessionMetadataOperation = { ...operation, status: 'applied', needsReconciliation: pending || undefined, error: undefined };
      getConnection().transaction(() => {
        if (operation.kind === 'archive' || operation.kind === 'restore') sessionStateDb.update(operation.sessionId, { ...sessionStateDb.get(operation.sessionId), nativeArchiveSynced: true });
        if (operation.kind === 'rename') {
          const state = sessionStateDb.get(operation.sessionId);
          if (operation.origin !== 'native' || state.titleSource === 'fallback') sessionStateDb.update(operation.sessionId, { ...state, titleSource: operation.origin ?? 'manual' });
        }
        if (native && sessionsDb.getSessionById(operation.sessionId)?.provider_session_id === reference.nativeSessionId) sessionMetadataMirrorService.commit(operation.sessionId, native);
        sessionMetadataOperationsDb.save(next);
      })();
      publish(next);
      if (!pending && stored.receipt) provider.mutationReceipts?.release(stored.receipt);
      void broadcastSessionUpserted(operation.sessionId).catch((error) => console.error('[MetadataOperations] Sidebar update failed', errorMessage(error)));
      return next;
    }
    if (pending) return save({ ...operation, status: 'unknown', error: 'The native metadata request may still be running. Reconcile before changing the session again.' });
    if (stored.receipt) provider.mutationReceipts?.release(stored.receipt);
    return save({ ...operation, status: 'failed', needsReconciliation: undefined, error: operation.error ?? 'The native metadata change was not confirmed.' });
  } catch (error) { return save({ ...operation, status: 'unknown', error: errorMessage(error) }); }
}

/** Metadata lifecycle and title services share durable native write ordering, acknowledgement and read-only recovery. */
export const sessionMetadataOperationsService = {
  latest: (sessionId: string) => sessionMetadataOperationsDb.latest(sessionId),
  async execute(request: MetadataRequest, suppliedLease?: SessionExecutionLease): Promise<SessionMetadataOperation> {
    const operationId = request.operationId ?? randomUUID();
    const existing = existingRequest(request, operationId);
    if (existing) return existing;
    const lease = suppliedLease ?? (request.kind === 'archive' || request.kind === 'restore' || request.kind === 'delete'
      ? sessionExecutionService.acquire(request.sessionId, 'mutation') : await sessionExecutionService.acquireSessionWrite(request.sessionId));
    try {
      const completed = existingRequest(request, operationId);
      if (completed) return completed;
      const { provider, reference } = resolve(request.sessionId);
      if (request.nativeSessionId) reference.nativeSessionId = request.nativeSessionId;
      const existed = await provider.sessionMetadata!.exists(reference);
      const before = await provider.sessionMetadata!.read(reference);
      if (request.origin === 'native' && (sessionStateDb.get(request.sessionId).titleSource !== 'fallback' || request.historyVersion !== sessionStateDb.get(request.sessionId).historyVersion || before.title)) return {
        ...request, operationId, status: 'failed', error: 'The isolated title no longer belongs to the current unnamed history.',
      };
      if (['archive', 'restore', 'delete'].includes(request.kind) && before.active) throw new AppError('Stop the active native turn before changing visibility or deleting this session.', { code: 'SESSION_BUSY', statusCode: 409 });
      await providerRuntimeService.observeSession(request.sessionId);
      let operation: SessionMetadataOperation = { ...request, operationId, status: 'submitting' };
      sessionMetadataOperationsDb.save(operation, before, existed); publish(operation);
      const onSubmitted = (receipt: ProviderSubmissionReceipt) => sessionMetadataOperationsDb.save(operation, undefined, undefined, receipt);
      try {
        if (!matches(operation, before)) switch (request.kind) {
          case 'rename': await provider.sessionMetadata!.rename(reference, request.title!, onSubmitted); break;
          case 'archive': await provider.sessionMetadata!.archive(reference, onSubmitted); break;
          case 'restore': await provider.sessionMetadata!.restore(reference, onSubmitted); break;
          case 'settings': await provider.sessionMetadata!.updateSettings(reference, request.settings!, onSubmitted); break;
          case 'delete': await provider.sessionMetadata!.delete(reference, onSubmitted); break;
        }
      } catch (error) { operation = { ...operation, error: errorMessage(error) }; }
      return await reconcile(operation);
    } finally { if (!suppliedLease) lease.release(); }
  },
  async requireApplied(request: MetadataRequest, suppliedLease?: SessionExecutionLease): Promise<void> {
    const operation = await sessionMetadataOperationsService.execute(request, suppliedLease);
    if (operation.status !== 'applied' || operation.needsReconciliation) throw new AppError(operation.error ?? 'The native metadata result needs reconciliation.', {
      code: operation.status === 'failed' ? 'METADATA_OPERATION_FAILED' : 'METADATA_OPERATION_UNRESOLVED', statusCode: 409, details: { operationId: operation.operationId },
    });
  },
  async recover(sessionId: string, operationId: string): Promise<SessionMetadataOperation> {
    const stored = sessionMetadataOperationsDb.get(operationId);
    if (!stored || stored.operation.sessionId !== sessionId) throw new AppError('Metadata operation was not found.', { code: 'OPERATION_NOT_FOUND', statusCode: 404 });
    const lease = await sessionExecutionService.acquireSessionWrite(sessionId, operationId, 'metadata');
    try {
      const current = sessionMetadataOperationsDb.get(operationId)!.operation;
      if ((current.status === 'applied' || current.status === 'failed') && !current.needsReconciliation) return current;
      return await reconcile(current);
    } finally { lease.release(); }
  },
  restorePending(): void { for (const operation of sessionMetadataOperationsDb.pending()) sessionExecutionService.block(operation.sessionId, operation.operationId, 'metadata'); },
};
