import { getConnection, sessionsDb, sessionStateDb, sessionMigrationOperationsDb } from '@/modules/database/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';
import { sessionHistoryCache } from '@/modules/providers/services/session-history-cache.service.js';
import { broadcastSessionUpserted, broadcastToConnectedClients } from '@/modules/websocket/index.js';
import type { SessionMigrationRecord, SessionMigrationOperation } from '@/shared/index.js';
import { AppError, errorMessage } from '@/shared/index.js';

function resolve(sessionId: string) {
  const session = sessionsDb.getSessionById(sessionId);
  if (!session?.provider_session_id) throw new AppError('Native conversation is unavailable.', { code: 'SESSION_NOT_READY', statusCode: 409 });
  const provider = providerRegistry.resolveProvider(session.provider);
  if (!provider.historyMigration || !provider.sessionMetadata) throw new AppError('Official migration is unavailable.', { code: 'MIGRATION_UNAVAILABLE', statusCode: 409 });
  return { provider, reference: { nativeSessionId: session.provider_session_id, projectPath: session.project_path ?? '' } };
}
function save(record: SessionMigrationRecord): SessionMigrationOperation {
  sessionMigrationOperationsDb.save(record);
  const operation = record.operation;
  if (['submitting', 'unknown'].includes(operation.status) || operation.needsReconciliation) sessionExecutionService.block(operation.sessionId, operation.operationId, 'migration');
  else sessionExecutionService.unblock(operation.sessionId, operation.operationId, 'migration');
  broadcastToConnectedClients(JSON.stringify({ kind: 'migration_operation', sessionId: operation.sessionId, operation }));
  return operation;
}
async function reconcile(record: SessionMigrationRecord): Promise<SessionMigrationOperation> {
  const { provider, reference } = resolve(record.operation.sessionId); reference.nativeSessionId = record.nativeSessionId;
  const outcome = record.receipt ? provider.historyMigration!.outcome(record.receipt) : 'not-submitted';
  const pending = outcome === 'pending' || outcome === 'unknown';
  try {
    const native = await provider.sessionMetadata!.read(reference);
    if (native.historyMode === 'paginated') {
      const state = sessionStateDb.get(record.operation.sessionId);
      getConnection().transaction(() => {
        if (record.operation.status !== 'applied') {
          if (sessionsDb.getSessionById(record.operation.sessionId)?.provider_session_id !== record.nativeSessionId) throw new AppError('The application thread binding changed.', { code: 'HISTORY_VERSION_CHANGED', statusCode: 409 });
          if (native.path) sessionsDb.repointSessionToProviderSession(record.operation.sessionId, { providerSessionId: record.nativeSessionId, jsonlPath: native.path });
          sessionStateDb.update(record.operation.sessionId, { ...state, historyVersion: state.historyVersion + 1 });
        }
        record.operation = { ...record.operation, status: 'applied', historyVersion: sessionStateDb.get(record.operation.sessionId).historyVersion, needsReconciliation: pending || undefined, error: undefined };
        sessionMigrationOperationsDb.save(record);
      })();
      sessionHistoryCache.invalidate(record.operation.sessionId); save(record);
      broadcastToConnectedClients(JSON.stringify({ kind: 'history_refresh_required', sessionId: record.operation.sessionId, historyVersion: record.operation.historyVersion }));
      await broadcastSessionUpserted(record.operation.sessionId);
      return record.operation;
    }
    return save({ ...record, operation: { ...record.operation, status: pending ? 'unknown' : 'failed', error: record.operation.error ?? record.operation.report?.message ?? 'The official tool did not migrate this conversation.' } });
  } catch (error) { return save({ ...record, operation: { ...record.operation, status: 'unknown', error: errorMessage(error) } }); }
}

/** Migration routes require a preview and user confirmation; only official per-thread apply commands change storage. */
export const sessionMigrationService = {
  latest: (sessionId: string) => sessionMigrationOperationsDb.latest(sessionId)?.operation ?? null,
  async preview(sessionId: string) {
    const { provider, reference } = resolve(sessionId);
    const historyVersion = sessionStateDb.get(sessionId).historyVersion;
    const report = await provider.historyMigration!.inspect(reference);
    return { report, historyVersion };
  },
  async start(sessionId: string, operationId: string, historyVersion: number): Promise<SessionMigrationOperation> {
    const existing = sessionMigrationOperationsDb.get(operationId);
    if (existing) { if (existing.operation.sessionId !== sessionId) throw new AppError('Migration operation belongs to another session.', { code: 'OPERATION_ID_CONFLICT', statusCode: 409 }); return existing.operation; }
    const lease = sessionExecutionService.acquire(sessionId, 'mutation'); let transferred = false;
    try {
      const { provider, reference } = resolve(sessionId);
      if (historyVersion !== sessionStateDb.get(sessionId).historyVersion) throw new AppError('History changed since the migration preview.', { code: 'HISTORY_VERSION_CHANGED', statusCode: 409 });
      const native = await provider.sessionMetadata!.read(reference);
      const queue = await provider.sessionQueue?.list(reference) ?? [];
      const activities = await provider.sessionActivities?.read(reference) ?? [];
      if (native.active || queue.length || activities.some((entry) => entry.status === 'running')) throw new AppError('Stop native work and remove queued inputs before migration.', { code: 'SESSION_BUSY', statusCode: 409 });
      let record: SessionMigrationRecord = { nativeSessionId: reference.nativeSessionId, operation: { sessionId, operationId, historyVersion, status: 'submitting' } }; save(record);
      const task = async () => {
        try { record.operation.report = await provider.historyMigration!.apply(reference, (receipt) => { record.receipt = receipt; sessionMigrationOperationsDb.save(record); }); }
        catch (error) { record.operation.error = errorMessage(error); }
        finally { try { await reconcile(record); } finally { lease.release(); } }
      };
      transferred = true; void Promise.resolve().then(task).catch((error) => console.error('[Migration] Recovery failed', errorMessage(error)));
      return record.operation;
    } finally { if (!transferred) lease.release(); }
  },
  async recover(sessionId: string, operationId: string): Promise<SessionMigrationOperation> {
    const record = sessionMigrationOperationsDb.get(operationId);
    if (!record || record.operation.sessionId !== sessionId) throw new AppError('Migration operation was not found.', { code: 'OPERATION_NOT_FOUND', statusCode: 404 });
    const lease = await sessionExecutionService.acquireSessionWrite(sessionId, operationId, 'migration');
    try { return await reconcile(record); } finally { lease.release(); }
  },
  restorePending(): void { for (const record of sessionMigrationOperationsDb.pending()) sessionExecutionService.block(record.operation.sessionId, record.operation.operationId, 'migration'); },
};
