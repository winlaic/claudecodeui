import { createHash, randomUUID } from 'node:crypto';

import { getConnection, sessionsDb, sessionStateDb, sessionHistoryOperationsDb, asyncQuestionsDb } from '@/modules/database/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';
import { sessionHistoryCache } from '@/modules/providers/services/session-history-cache.service.js';
import { asyncQuestionsService } from '@/modules/providers/services/async-questions.service.js';
import { broadcastToConnectedClients, broadcastSessionUpserted } from '@/modules/websocket/index.js';
import type { IProvider, ProviderHistoryReference, ProviderHistorySnapshot, SessionExecutionLease, SessionHistoryOperation, SessionRestoredInput, ProviderSubmissionReceipt, ProviderSubmissionOutcome } from '@/shared/index.js';
import { AppError, errorMessage, areSessionInputsEquivalent } from '@/shared/index.js';

// Bind confirmation to the ordered native history and the exact queue contents,
// including edits that preserve a queue ID and appends that preserve the epoch.
function previewToken(sessionId: string, historyVersion: number, targetTurnId: string, snapshot: ProviderHistorySnapshot): string {
  return createHash('sha256').update(JSON.stringify([
    sessionId, historyVersion, targetTurnId, snapshot.nativeSessionId, snapshot.turnIds,
    snapshot.restoredInput, snapshot.queuedInputs,
  ])).digest('hex');
}

type OperationRequest = {
  previewToken: string;
  sessionId: string;
  targetTurnId: string;
  historyVersion: number;
  operationId: string;
  kind: SessionHistoryOperation['kind'];
  replacementInput?: SessionRestoredInput;
  sendClientId?: string;
};

function resolve(sessionId: string): { provider: IProvider; reference: ProviderHistoryReference } {
  const row = sessionsDb.getSessionById(sessionId);
  if (!row) throw new AppError('Session was not found.', { code: 'SESSION_NOT_FOUND', statusCode: 404 });
  const provider = providerRegistry.resolveProvider(row.provider);
  if (!provider.historyOperations || !row.provider_session_id) throw new AppError('Native history operations are unavailable for this session.', { code: 'HISTORY_OPERATION_UNAVAILABLE', statusCode: 409 });
  return { provider, reference: { nativeSessionId: row.provider_session_id, projectPath: row.project_path ?? '' } };
}

function receiptOutcome(sessionId: string, receipt: ProviderSubmissionReceipt | undefined): ProviderSubmissionOutcome {
  return receipt ? resolve(sessionId).provider.mutationReceipts?.outcome(receipt) ?? 'unknown' : 'not-submitted';
}

function releaseReceipt(sessionId: string, receipt: ProviderSubmissionReceipt | undefined): void {
  if (receipt) resolve(sessionId).provider.mutationReceipts?.release(receipt);
}

function hasPendingCancellations(operation: SessionHistoryOperation): boolean {
  const receipts = sessionHistoryOperationsDb.get(operation.operationId)?.cancellationReceipts ?? [];
  const pending = receipts.filter((receipt) => {
    const outcome = receiptOutcome(operation.sessionId, receipt);
    return outcome === 'pending' || outcome === 'unknown';
  });
  // Clear durable references before releasing transport receipts; a crash may lose only terminal receipts.
  sessionHistoryOperationsDb.setCancellationReceipts(operation.operationId, pending);
  for (const receipt of receipts) if (!pending.includes(receipt)) releaseReceipt(operation.sessionId, receipt);
  return pending.length > 0;
}

function publish(operation: SessionHistoryOperation): void {
  broadcastToConnectedClients(JSON.stringify({ kind: 'history_operation', sessionId: operation.sessionId, historyVersion: operation.historyVersion, operation: attachmentSources(operation) }));
}

function attachmentSources(operation: SessionHistoryOperation): SessionHistoryOperation {
  const source = (input: SessionRestoredInput | undefined, name: 'restored' | 'replacement' | 'cancelled', inputIndex?: number) => input ? { ...input,
    attachmentSource: { type: 'operation' as const, operationId: operation.operationId, input: name, inputIndex } } : undefined;
  return { ...operation, restoredInput: source(operation.restoredInput, 'restored'), replacementInput: source(operation.replacementInput, 'replacement'),
    cancelledQueuedInputs: operation.cancelledQueuedInputs?.map((input, index) => source(input, 'cancelled', index)!) };
}

function save(operation: SessionHistoryOperation, before?: ProviderHistorySnapshot): SessionHistoryOperation {
  sessionHistoryOperationsDb.save(operation, before);
  if (operation.status === 'submitting' || operation.status === 'unknown' || operation.sendStatus === 'submitting' || operation.sendStatus === 'unknown' || operation.needsReconciliation) sessionExecutionService.block(operation.sessionId, operation.operationId);
  else sessionExecutionService.unblock(operation.sessionId, operation.operationId);
  publish(operation);
  return attachmentSources(operation);
}

function sameTurns(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

/** Commit the native result, application revision and revoked interactions as one database transaction. */
function commitApplied(operation: SessionHistoryOperation, after: ProviderHistorySnapshot): SessionHistoryOperation {
  const state = sessionStateDb.get(operation.sessionId);
  const providerReceipt = sessionHistoryOperationsDb.get(operation.operationId)?.providerReceipt;
  const outcome = receiptOutcome(operation.sessionId, providerReceipt);
  const needsReconciliation = hasPendingCancellations(operation) || outcome === 'pending' || outcome === 'unknown';
  const next: SessionHistoryOperation = { ...operation, needsReconciliation: needsReconciliation || undefined, status: 'applied', historyVersion: state.historyVersion + 1, error: undefined };
  getConnection().transaction(() => {
    sessionsDb.repointSessionToProviderSession(operation.sessionId, { providerSessionId: after.nativeSessionId, jsonlPath: after.path ?? '' });
    sessionStateDb.update(operation.sessionId, { ...state, historyVersion: next.historyVersion });
    for (const question of asyncQuestionsDb.list(operation.sessionId)) {
      if (question.threadId !== after.nativeSessionId) continue;
      // Dismissing a card is a UI decision independent of which answer turns survive a revert.
      if (question.status === 'dismissed') {
        asyncQuestionsDb.update({ ...question, historyVersion: next.historyVersion });
        continue;
      }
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
  if (needsReconciliation) sessionExecutionService.block(operation.sessionId, operation.operationId);
  else { releaseReceipt(operation.sessionId, providerReceipt); sessionExecutionService.unblock(operation.sessionId, operation.operationId); }
  for (const question of asyncQuestionsDb.list(operation.sessionId)) asyncQuestionsService.publish(question);
  broadcastToConnectedClients(JSON.stringify({ kind: 'history_truncated', sessionId: operation.sessionId, anchorId: operation.targetTurnId, historyVersion: next.historyVersion, operationId: operation.operationId }));
  publish(next);
  void broadcastSessionUpserted(operation.sessionId).catch((error) => console.error('[HistoryOperations] Sidebar update failed', error));
  return attachmentSources(next);
}

async function reconcile(operation: SessionHistoryOperation, before: ProviderHistorySnapshot): Promise<SessionHistoryOperation> {
  const { provider, reference } = resolve(operation.sessionId);
  try {
    const after = await provider.historyOperations!.inspect(reference);
    const removed = before.queuedInputs.filter((queued) => !after.queuedInputs.some((entry) => entry.id === queued.id));
    const cancelled = [];
    for (const queued of removed) if (!await provider.sessionQueue!.hasInput(reference, queued.clientId)) cancelled.push(queued.input);
    operation = { ...operation, cancelledQueuedInputs: cancelled };
    const expected = before.turnIds.slice(0, before.turnIds.indexOf(operation.targetTurnId));
    if (sameTurns(after.turnIds, expected)) return commitApplied(operation, after);
    if (sameTurns(after.turnIds, before.turnIds)) {
      const receipt = sessionHistoryOperationsDb.get(operation.operationId)?.providerReceipt;
      const outcome = receiptOutcome(operation.sessionId, receipt);
      if (hasPendingCancellations(operation) || outcome === 'pending' || outcome === 'unknown') return save({ ...operation, status: 'unknown', error: 'A native queue or history request may still be running. Reconcile its receipt before continuing.' });
      releaseReceipt(operation.sessionId, receipt);
      return save({ ...operation, status: 'failed', error: operation.error ?? 'The native history was not changed.' });
    }
    return save({ ...operation, status: 'unknown', error: 'Native history differs from both the original and requested prefix. Reload and reconcile before continuing.' });
  } catch (error) {
    return save({ ...operation, status: 'unknown', error: errorMessage(error) });
  }
}

/** Provider routes and the chat gateway coordinate native mutations without replaying uncertain writes. */
export const sessionHistoryOperationsService = {
  latest(sessionId: string): SessionHistoryOperation | null {
    const operation = sessionHistoryOperationsDb.latest(sessionId);
    return operation ? attachmentSources(operation) : null;
  },

  async preview(sessionId: string, targetTurnId: string) {
    const { provider, reference } = resolve(sessionId);
    const historyVersion = sessionStateDb.get(sessionId).historyVersion;
    const snapshot = await provider.historyOperations!.inspect(reference, targetTurnId);
    if (sessionStateDb.get(sessionId).historyVersion !== historyVersion) throw new AppError('History changed during preview.', { code: 'HISTORY_VERSION_CHANGED', statusCode: 409 });
    return { historyVersion, targetTurnId, previewToken: previewToken(sessionId, historyVersion, targetTurnId, snapshot), removedTurns: snapshot.turnIds.length - snapshot.turnIds.indexOf(targetTurnId),
      canRevert: snapshot.canRevert && !snapshot.active, reason: snapshot.active ? 'SESSION_BUSY' : snapshot.reason,
      restoredInput: snapshot.restoredInput, queuedInputs: snapshot.queuedInputs };
  },

  supports(sessionId: string): boolean {
    const row = sessionsDb.getSessionById(sessionId);
    return Boolean(row && providerRegistry.resolveProvider(row.provider).historyOperations);
  },

  /** A durable cancellation prevents a delayed browser frame from submitting an edit that never reached native mutation. */
  cancelUnsubmitted(sessionId: string, operationId: string, targetTurnId: string, historyVersion: number): SessionHistoryOperation {
    const lease = sessionExecutionService.acquire(sessionId, 'mutation');
    try {
      const existing = sessionHistoryOperationsDb.get(operationId)?.operation;
      if (existing) {
        if (existing.sessionId !== sessionId) throw new AppError('Operation belongs to a different session.', { code: 'OPERATION_ID_CONFLICT', statusCode: 409 });
        return attachmentSources(existing);
      }
      resolve(sessionId);
      return save({ sessionId, operationId, targetTurnId, historyVersion, kind: 'edit-send', status: 'failed', sendStatus: 'failed', error: 'The request was cancelled before native submission. The browser retains the replacement draft.' });
    } finally { lease.release(); }
  },

  async execute(request: OperationRequest, suppliedLease?: SessionExecutionLease): Promise<SessionHistoryOperation> {
    const existing = sessionHistoryOperationsDb.get(request.operationId);
    if (existing) {
      if (existing.operation.sessionId !== request.sessionId || existing.operation.kind !== request.kind || existing.operation.targetTurnId !== request.targetTurnId
        || (request.replacementInput && existing.operation.replacementInput && !areSessionInputsEquivalent(request.replacementInput, existing.operation.replacementInput))) {
        throw new AppError('Operation ID belongs to a different request.', { code: 'OPERATION_ID_CONFLICT', statusCode: 409 });
      }
      return attachmentSources(existing.operation);
    }
    const lease = suppliedLease ?? sessionExecutionService.acquire(request.sessionId, 'mutation');
    sessionExecutionService.assertOwned(request.sessionId, lease);
    const previousKind = lease.kind;
    lease.kind = 'mutation';
    try {
      const { provider, reference } = resolve(request.sessionId);
      if (sessionStateDb.get(request.sessionId).historyVersion !== request.historyVersion) throw new AppError('History changed. Preview the operation again.', { code: 'HISTORY_VERSION_CHANGED', statusCode: 409 });
      const before = await provider.historyOperations!.inspect(reference, request.targetTurnId);
      if (!before.canRevert || before.active) throw new AppError('The session cannot be reverted in its current state.', { code: before.active ? 'SESSION_BUSY' : before.reason ?? 'HISTORY_OPERATION_UNAVAILABLE', statusCode: 409 });
      if (request.previewToken !== previewToken(request.sessionId, request.historyVersion, request.targetTurnId, before)
        || sessionStateDb.get(request.sessionId).historyVersion !== request.historyVersion) {
        throw new AppError('The conversation or queue changed. Preview the operation again.', { code: 'HISTORY_VERSION_CHANGED', statusCode: 409 });
      }
      const { previewToken: _token, ...confirmed } = request;
      let operation: SessionHistoryOperation = { ...confirmed, status: 'preparing', restoredInput: before.restoredInput,
        cancelledQueuedInputs: [], sendStatus: request.kind === 'edit-send' ? 'pending' : undefined,
        sendClientId: request.kind === 'edit-send' ? request.sendClientId ?? randomUUID() : undefined };
      save(operation, before);
      // Persist intent before any queue or history mutation. A crash must not lose the recovery inputs.
      operation = save({ ...operation, status: 'submitting' });
      try {
        for (const queued of before.queuedInputs) {
          await provider.sessionQueue!.remove(reference, queued.id, (receipt) => {
            const receipts = sessionHistoryOperationsDb.get(operation.operationId)!.cancellationReceipts;
            sessionHistoryOperationsDb.setCancellationReceipts(operation.operationId, [...receipts, receipt]);
          });
          operation = save({ ...operation, cancelledQueuedInputs: [...operation.cancelledQueuedInputs!, queued.input] });
          hasPendingCancellations(operation);
        }
        // Native queue changes outside CloudCLI also invalidate the preview.
        const current = await provider.historyOperations!.inspect(reference, request.targetTurnId);
        if (current.queuedInputs.length || !sameTurns(current.turnIds, before.turnIds) || current.active) throw new Error('The native conversation changed before revert.');
        await provider.historyOperations!.revert(reference, request.targetTurnId, (receipt) => { sessionHistoryOperationsDb.save(operation, undefined, receipt); }, before.turnIds);
      } catch (error) {
        operation = { ...operation, error: errorMessage(error) };
      }
      // Even an RPC error may follow a persisted native revert; inspect rather than assume failure.
      return await reconcile(operation, before);
    } finally {
      lease.kind = previousKind;
      if (!suppliedLease) lease.release();
    }
  },

  get(sessionId: string, operationId: string): SessionHistoryOperation {
    const stored = sessionHistoryOperationsDb.get(operationId);
    if (!stored || stored.operation.sessionId !== sessionId) throw new AppError('Operation was not found.', { code: 'OPERATION_NOT_FOUND', statusCode: 404 });
    return attachmentSources(stored.operation);
  },

  beginSend(sessionId: string, operationId: string): SessionHistoryOperation {
    const operation = sessionHistoryOperationsService.get(sessionId, operationId);
    if (operation.needsReconciliation) throw new AppError('Reconcile the original native request before sending the edit.', { code: 'HISTORY_OPERATION_UNRESOLVED', statusCode: 409 });
    if (operation.status !== 'applied' || operation.sendStatus !== 'pending') throw new AppError('This edit cannot be submitted again.', { code: 'EDIT_SEND_ALREADY_SUBMITTED', statusCode: 409 });
    return save({ ...operation, sendStatus: 'submitting' });
  },

  recordSendReceipt(sessionId: string, operationId: string, receipt: ProviderSubmissionReceipt): void {
    sessionHistoryOperationsDb.save(sessionHistoryOperationsService.get(sessionId, operationId), undefined, undefined, receipt);
  },

  markSendAccepted(sessionId: string, operationId: string): void {
    const operation = sessionHistoryOperationsService.get(sessionId, operationId);
    if (operation.sendStatus === 'accepted') return;
    save({ ...operation, sendStatus: 'accepted', error: undefined });
    releaseReceipt(sessionId, sessionHistoryOperationsDb.get(operationId)?.sendReceipt);
  },

  async settleSend(sessionId: string, operationId: string, error?: string): Promise<SessionHistoryOperation> {
    const operation = sessionHistoryOperationsService.get(sessionId, operationId);
    const { provider, reference } = resolve(sessionId);
    try {
      const accepted = await provider.historyOperations!.hasInput(reference, operation.sendClientId!);
      const receipt = sessionHistoryOperationsDb.get(operationId)?.sendReceipt;
      const outcome = receiptOutcome(sessionId, receipt);
      if (!accepted && operation.sendStatus !== 'accepted' && (outcome === 'pending' || outcome === 'unknown')) return save({ ...operation, sendStatus: 'unknown', error: 'The replacement request still needs receipt reconciliation.' });
      releaseReceipt(sessionId, receipt);
      const confirmed = accepted || operation.sendStatus === 'accepted' || outcome === 'succeeded';
      return save({ ...operation, sendStatus: confirmed ? 'accepted' : 'failed', error: confirmed ? undefined : error ?? 'The replacement input was not accepted. It remains available as a draft.' });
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
      if (operation.status === 'applied' && operation.needsReconciliation) {
        const outcome = receiptOutcome(sessionId, stored.providerReceipt);
        if (hasPendingCancellations(operation) || outcome === 'pending' || outcome === 'unknown') return operation;
        releaseReceipt(sessionId, stored.providerReceipt);
        operation = save({ ...operation, needsReconciliation: undefined });
      }
      if (operation.status === 'applied' && (operation.sendStatus === 'submitting' || operation.sendStatus === 'unknown')) return sessionHistoryOperationsService.settleSend(sessionId, operationId);
      return operation;
    } finally { lease.release(); }
  },

  /** Server startup blocks unresolved sessions before accepting traffic; recovery performs only reads. */
  restorePending(): void {
    for (const operation of sessionHistoryOperationsDb.pending()) sessionExecutionService.block(operation.sessionId, operation.operationId);
  },
};
