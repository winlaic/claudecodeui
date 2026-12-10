import { randomUUID } from 'node:crypto';

import { getConnection, sessionsDb, sessionStateDb, sessionHistoryOperationsDb, asyncQuestionsDb } from '@/modules/database/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';
import { sessionHistoryCache } from '@/modules/providers/services/session-history-cache.service.js';
import { asyncQuestionsService } from '@/modules/providers/services/async-questions.service.js';
import { broadcastToConnectedClients, broadcastSessionUpserted } from '@/modules/websocket/index.js';
import type { IProvider } from '@/shared/interfaces.js';
import type { ProviderHistoryReference, ProviderHistorySnapshot, SessionExecutionLease, SessionHistoryOperation, SessionRestoredInput } from '@/shared/types.js';
import { AppError, errorMessage } from '@/shared/utils.js';

type OperationRequest = {
  sessionId: string;
  targetTurnId: string;
  historyVersion: number;
  operationId: string;
  kind: SessionHistoryOperation['kind'];
  replacementInput?: SessionRestoredInput;
};

function resolve(sessionId: string): { provider: IProvider; reference: ProviderHistoryReference } {
  const row = sessionsDb.getSessionById(sessionId);
  if (!row) throw new AppError('Session was not found.', { code: 'SESSION_NOT_FOUND', statusCode: 404 });
  const provider = providerRegistry.resolveProvider(row.provider);
  if (!provider.historyOperations || !row.provider_session_id) throw new AppError('Native history operations are unavailable for this session.', { code: 'HISTORY_OPERATION_UNAVAILABLE', statusCode: 409 });
  return { provider, reference: { nativeSessionId: row.provider_session_id, projectPath: row.project_path ?? '' } };
}

function publish(operation: SessionHistoryOperation): void {
  broadcastToConnectedClients(JSON.stringify({ kind: 'history_operation', sessionId: operation.sessionId, historyVersion: operation.historyVersion, operation }));
}

function save(operation: SessionHistoryOperation, before?: ProviderHistorySnapshot): SessionHistoryOperation {
  sessionHistoryOperationsDb.save(operation, before);
  if (operation.status === 'unknown' || operation.sendStatus === 'unknown') sessionExecutionService.block(operation.sessionId, operation.operationId);
  else sessionExecutionService.unblock(operation.sessionId, operation.operationId);
  publish(operation);
  return operation;
}

function sameTurns(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

/** Commit the native result, application revision and revoked interactions as one database transaction. */
function commitApplied(operation: SessionHistoryOperation, after: ProviderHistorySnapshot): SessionHistoryOperation {
  const state = sessionStateDb.get(operation.sessionId);
  const next: SessionHistoryOperation = { ...operation, status: 'applied', historyVersion: state.historyVersion + 1, error: undefined };
  getConnection().transaction(() => {
    sessionsDb.repointSessionToProviderSession(operation.sessionId, { providerSessionId: after.nativeSessionId, jsonlPath: after.path ?? '' });
    sessionStateDb.update(operation.sessionId, { ...state, historyVersion: next.historyVersion });
    for (const question of asyncQuestionsDb.list(operation.sessionId)) {
      if (question.threadId !== after.nativeSessionId) continue;
      const sourceRetained = question.sourceTurnId && after.turnIds.includes(question.sourceTurnId);
      const answerRetained = question.answerSourceTurnId && after.turnIds.includes(question.answerSourceTurnId);
      asyncQuestionsDb.update({ ...question, historyVersion: next.historyVersion,
        needsHistoryRebuild: !question.sourceTurnId || (question.status === 'answered' && !question.answerSourceTurnId),
        status: !sourceRetained ? 'revoked' : answerRetained ? 'answered' : 'pending',
        answers: answerRetained ? question.answers : undefined, submissionId: undefined, error: undefined });
    }
    sessionHistoryOperationsDb.save(next);
  })();
  sessionHistoryCache.invalidate(operation.sessionId);
  sessionExecutionService.unblock(operation.sessionId, operation.operationId);
  for (const question of asyncQuestionsDb.list(operation.sessionId)) asyncQuestionsService.publish(question);
  broadcastToConnectedClients(JSON.stringify({ kind: 'history_truncated', sessionId: operation.sessionId, anchorId: operation.targetTurnId, historyVersion: next.historyVersion, operationId: operation.operationId }));
  publish(next);
  void broadcastSessionUpserted(operation.sessionId).catch((error) => console.error('[HistoryOperations] Sidebar update failed', error));
  return next;
}

async function reconcile(operation: SessionHistoryOperation, before: ProviderHistorySnapshot): Promise<SessionHistoryOperation> {
  const { provider, reference } = resolve(operation.sessionId);
  try {
    const after = await provider.historyOperations!.inspect(reference);
    operation = { ...operation, cancelledQueuedInputs: before.queuedInputs.filter((queued) => !after.queuedInputs.some((entry) => entry.id === queued.id)).map((queued) => queued.input) };
    const expected = before.turnIds.slice(0, before.turnIds.indexOf(operation.targetTurnId));
    if (sameTurns(after.turnIds, expected)) return commitApplied(operation, after);
    if (sameTurns(after.turnIds, before.turnIds)) return save({ ...operation, status: 'failed', error: operation.error ?? 'The native history was not changed.' });
    return save({ ...operation, status: 'unknown', error: 'Native history differs from both the original and requested prefix. Reload and reconcile before continuing.' });
  } catch (error) {
    return save({ ...operation, status: 'unknown', error: errorMessage(error) });
  }
}

/** Provider routes and the chat gateway coordinate native mutations without replaying uncertain writes. */
export const sessionHistoryOperationsService = {
  latest(sessionId: string): SessionHistoryOperation | null {
    return sessionHistoryOperationsDb.latest(sessionId);
  },

  async preview(sessionId: string, targetTurnId: string) {
    const { provider, reference } = resolve(sessionId);
    const historyVersion = sessionStateDb.get(sessionId).historyVersion;
    const snapshot = await provider.historyOperations!.inspect(reference, targetTurnId);
    if (sessionStateDb.get(sessionId).historyVersion !== historyVersion) throw new AppError('History changed during preview.', { code: 'HISTORY_VERSION_CHANGED', statusCode: 409 });
    return { historyVersion, targetTurnId, removedTurns: snapshot.turnIds.length - snapshot.turnIds.indexOf(targetTurnId),
      canRevert: snapshot.canRevert && !snapshot.active, reason: snapshot.active ? 'SESSION_BUSY' : snapshot.reason,
      restoredInput: snapshot.restoredInput, queuedInputs: snapshot.queuedInputs };
  },

  supports(sessionId: string): boolean {
    const row = sessionsDb.getSessionById(sessionId);
    return Boolean(row && providerRegistry.resolveProvider(row.provider).historyOperations);
  },

  async execute(request: OperationRequest, suppliedLease?: SessionExecutionLease): Promise<SessionHistoryOperation> {
    const existing = sessionHistoryOperationsDb.get(request.operationId);
    if (existing) {
      if (existing.operation.sessionId !== request.sessionId || existing.operation.kind !== request.kind || existing.operation.targetTurnId !== request.targetTurnId) {
        throw new AppError('Operation ID belongs to a different request.', { code: 'OPERATION_ID_CONFLICT', statusCode: 409 });
      }
      return existing.operation;
    }
    const lease = suppliedLease ?? sessionExecutionService.acquire(request.sessionId, 'mutation');
    sessionExecutionService.assertOwned(request.sessionId, lease);
    try {
      const { provider, reference } = resolve(request.sessionId);
      if (sessionStateDb.get(request.sessionId).historyVersion !== request.historyVersion) throw new AppError('History changed. Preview the operation again.', { code: 'HISTORY_VERSION_CHANGED', statusCode: 409 });
      const before = await provider.historyOperations!.inspect(reference, request.targetTurnId);
      if (!before.canRevert || before.active) throw new AppError('The session cannot be reverted in its current state.', { code: before.active ? 'SESSION_BUSY' : before.reason ?? 'HISTORY_OPERATION_UNAVAILABLE', statusCode: 409 });
      let operation: SessionHistoryOperation = { ...request, status: 'preparing', restoredInput: before.restoredInput,
        cancelledQueuedInputs: [], sendStatus: request.kind === 'edit-send' ? 'pending' : undefined,
        sendClientId: request.kind === 'edit-send' ? randomUUID() : undefined };
      save(operation, before);
      // Persist intent before any queue or history mutation. A crash must not lose the recovery inputs.
      operation = save({ ...operation, status: 'submitting' });
      try {
        for (const queued of before.queuedInputs) {
          await provider.sessionQueue!.remove(reference, queued.id);
          operation = save({ ...operation, cancelledQueuedInputs: [...operation.cancelledQueuedInputs!, queued.input] });
        }
        // Native queue changes outside CloudCLI also invalidate the preview.
        const current = await provider.historyOperations!.inspect(reference, request.targetTurnId);
        if (current.queuedInputs.length || !sameTurns(current.turnIds, before.turnIds) || current.active) throw new Error('The native conversation changed before revert.');
        await provider.historyOperations!.revert(reference, request.targetTurnId);
      } catch (error) {
        operation = { ...operation, error: errorMessage(error) };
      }
      // Even an RPC error may follow a persisted native revert; inspect rather than assume failure.
      return await reconcile(operation, before);
    } finally {
      if (!suppliedLease) lease.release();
    }
  },

  get(sessionId: string, operationId: string): SessionHistoryOperation {
    const stored = sessionHistoryOperationsDb.get(operationId);
    if (!stored || stored.operation.sessionId !== sessionId) throw new AppError('Operation was not found.', { code: 'OPERATION_NOT_FOUND', statusCode: 404 });
    return stored.operation;
  },

  beginSend(sessionId: string, operationId: string): SessionHistoryOperation {
    const operation = sessionHistoryOperationsService.get(sessionId, operationId);
    if (operation.status !== 'applied' || operation.sendStatus !== 'pending') throw new AppError('This edit cannot be submitted again.', { code: 'EDIT_SEND_ALREADY_SUBMITTED', statusCode: 409 });
    return save({ ...operation, sendStatus: 'submitting' });
  },

  async settleSend(sessionId: string, operationId: string, error?: string): Promise<SessionHistoryOperation> {
    const operation = sessionHistoryOperationsService.get(sessionId, operationId);
    const { provider, reference } = resolve(sessionId);
    try {
      const accepted = await provider.historyOperations!.hasInput(reference, operation.sendClientId!);
      return save({ ...operation, sendStatus: accepted ? 'accepted' : 'failed', error: accepted ? undefined : error ?? 'The replacement input was not accepted. It remains available as a draft.' });
    } catch (readError) {
      return save({ ...operation, sendStatus: 'unknown', error: errorMessage(readError) });
    }
  },

  async recover(sessionId: string, operationId: string): Promise<SessionHistoryOperation> {
    const lease = sessionExecutionService.acquireRecovery(sessionId, operationId);
    try {
      const stored = sessionHistoryOperationsDb.get(operationId);
      if (!stored || stored.operation.sessionId !== sessionId) throw new AppError('Operation was not found.', { code: 'OPERATION_NOT_FOUND', statusCode: 404 });
      let operation = stored.operation;
      if ((operation.status === 'unknown' || operation.status === 'submitting') && stored.before) operation = await reconcile(operation, stored.before);
      if (operation.status === 'applied' && (operation.sendStatus === 'submitting' || operation.sendStatus === 'unknown')) return sessionHistoryOperationsService.settleSend(sessionId, operationId);
      return operation;
    } finally { lease.release(); }
  },

  /** Server startup blocks unresolved sessions before accepting traffic; recovery performs only reads. */
  restorePending(): void {
    for (const operation of sessionHistoryOperationsDb.pending()) sessionExecutionService.block(operation.sessionId, operation.operationId);
  },
};
