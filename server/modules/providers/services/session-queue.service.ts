import { createHash } from 'node:crypto';

import { sessionsDb, sessionQueueOperationsDb, sessionDraftsDb } from '@/modules/database/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { sessionMetadataService } from '@/modules/providers/services/session-metadata.service.js';
import { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';
import { providerRuntimeService } from '@/modules/providers/services/provider-runtime.service.js';
import { verifySessionInput } from '@/modules/providers/services/session-input.service.js';
import { broadcastToConnectedClients } from '@/modules/websocket/index.js';
import type { ProviderHistoryReference, ProviderSubmissionReceipt, SessionQueueOperation, SessionQueueSnapshot } from '@/shared/index.js';
import { AppError, areSessionInputsEquivalent, errorMessage, readQueuedChatMessage } from '@/shared/index.js';
import { isImageAttachmentDescriptor, normalizeAttachmentDescriptors } from '@/shared/image-attachments.js';

type QueueRequest = Omit<SessionQueueOperation, 'status' | 'needsReconciliation' | 'error'>;

function existingRequest(request: QueueRequest): SessionQueueOperation | undefined {
  const existing = sessionQueueOperationsDb.get(request.operationId)?.operation;
  if (!existing) return;
  if (existing.sessionId !== request.sessionId || existing.kind !== request.kind || (request.kind !== 'add' && existing.queuedInputId !== request.queuedInputId)
    || (request.kind === 'add' && existing.clientId !== request.clientId)
    || (existing.input && request.input && !areSessionInputsEquivalent(existing.input, request.input))
    || JSON.stringify(existing.queuedInputIds) !== JSON.stringify(request.queuedInputIds)) throw new AppError('Queue operation ID belongs to a different request.', { code: 'OPERATION_ID_CONFLICT', statusCode: 409 });
  return existing;
}

function resolve(sessionId: string) {
  const session = sessionsDb.getSessionById(sessionId);
  if (!session) throw new AppError('Session was not found.', { code: 'SESSION_NOT_FOUND', statusCode: 404 });
  const provider = providerRegistry.resolveProvider(session.provider);
  if (!provider.sessionQueue || !session.provider_session_id) throw new AppError('Native queue is not ready for this conversation.', { code: 'QUEUE_UNAVAILABLE', statusCode: 409 });
  const reference: ProviderHistoryReference = { nativeSessionId: session.provider_session_id, projectPath: session.project_path ?? '' };
  return { provider, reference };
}

async function requireVerifiableQueue(sessionId: string): Promise<void> {
  const native = await sessionMetadataService.read(sessionId);
  if (native?.historyMode === 'legacy') throw new AppError('Migrate this conversation before changing its native queue so consumed inputs can be verified.', { code: 'REQUIRES_NATIVE_MIGRATION', statusCode: 409 });
}

function save(operation: SessionQueueOperation, before?: SessionQueueSnapshot, receipt?: ProviderSubmissionReceipt): SessionQueueOperation {
  sessionQueueOperationsDb.save(operation, before, receipt);
  const { provider } = resolve(operation.sessionId);
  if (operation.status === 'unknown' || operation.needsReconciliation) sessionExecutionService.block(operation.sessionId, operation.operationId, 'queue');
  else sessionExecutionService.unblock(operation.sessionId, operation.operationId, 'queue');
  if (operation.status !== 'submitting' && operation.status !== 'unknown' && !operation.needsReconciliation) {
    const ticket = receipt ?? sessionQueueOperationsDb.get(operation.operationId)?.providerReceipt;
    if (ticket) provider.mutationReceipts?.release(ticket);
  }
  broadcastToConnectedClients(JSON.stringify({ kind: 'session_queue', sessionId: operation.sessionId, operation }));
  return operation;
}

async function reconcile(operation: SessionQueueOperation): Promise<SessionQueueOperation> {
  const { provider, reference } = resolve(operation.sessionId);
  const stored = sessionQueueOperationsDb.get(operation.operationId);
  const outcome = stored?.providerReceipt ? provider.mutationReceipts?.outcome(stored.providerReceipt) ?? 'unknown' : 'not-submitted';
  const pending = outcome === 'pending' || outcome === 'unknown';
  try {
    const queued = await provider.sessionQueue!.list(reference);
    const target = queued.find((entry) => operation.kind === 'add' ? entry.clientId === operation.clientId : entry.id === operation.queuedInputId);
    const delivered = operation.clientId ? await provider.sessionQueue!.hasInput(reference, operation.clientId) : false;
    let matches = false;
    switch (operation.kind) {
      case 'add': matches = Boolean(target && operation.input && areSessionInputsEquivalent(target.input, operation.input)) || delivered; break;
      case 'update': matches = Boolean(target && operation.input && areSessionInputsEquivalent(target.input, operation.input)); break;
      case 'remove': matches = !target && !delivered && !pending; break;
      case 'reorder': matches = queued.map((entry) => entry.id).join('\n') === operation.queuedInputIds!.join('\n'); break;
      case 'start': matches = delivered; break;
    }
    if (matches || (outcome === 'succeeded' && !(operation.kind === 'remove' && delivered))) return save({ ...operation, queuedInputId: target?.id ?? operation.queuedInputId, status: 'applied', needsReconciliation: pending || undefined, error: undefined });
    if (operation.kind === 'start' && !target && !delivered && (await sessionMetadataService.read(operation.sessionId))?.active) return save({ ...operation, status: 'unknown', error: 'The input left the native queue, but its accepted user item is not visible yet.' });
    if (pending) return save({ ...operation, status: 'unknown', error: operation.error ?? 'The native queue request may still be running. Reconcile before retrying.' });
    return save({ ...operation, status: 'failed', error: operation.error ?? (delivered ? 'This input has already been consumed.' : 'The native queue change was not applied.') });
  } catch (error) {
    if (!pending && operation.errorCode === 'CODEX_THREAD_WRITER_CONFLICT') return save({ ...operation, status: 'failed' });
    return save({ ...operation, status: 'unknown', error: errorMessage(error) });
  }
}

/** Queue routes coordinate native receipts; pending inputs remain owned by the provider. */
export const sessionQueueService = {
  observeInput(sessionId: string, clientId: string): void {
    const { provider } = resolve(sessionId);
    for (const operation of sessionQueueOperationsDb.list(sessionId)) {
      if (operation.clientId !== clientId || !['add', 'start'].includes(operation.kind) || !['submitting', 'unknown'].includes(operation.status)) continue;
      const receipt = sessionQueueOperationsDb.get(operation.operationId)?.providerReceipt;
      const outcome = receipt ? provider.mutationReceipts?.outcome(receipt) : 'not-submitted';
      save({ ...operation, status: 'applied', needsReconciliation: outcome === 'pending' || outcome === 'unknown' || undefined, error: undefined });
    }
  },
  ownsQueue(sessionId: string): boolean {
    const session = sessionsDb.getSessionById(sessionId);
    return Boolean(session?.provider_session_id && providerRegistry.resolveProvider(session.provider).sessionQueue);
  },
  legacyDraft(sessionId: string, userId: number) {
    const candidate = sessionDraftsDb.listQueuedMessages(sessionId).find((entry) => entry.userId === userId);
    const draft = candidate && readQueuedChatMessage(candidate.queuedMessage);
    if (!draft) return null;
    const attachments = normalizeAttachmentDescriptors(draft.attachments);
    return { content: draft.content, images: attachments.filter(isImageAttachmentDescriptor), files: attachments.filter((attachment) => !isImageAttachmentDescriptor(attachment)) };
  },
  async importLegacy(sessionId: string, userId: number): Promise<SessionQueueOperation | null> {
    const candidate = sessionDraftsDb.listQueuedMessages(sessionId).find((entry) => entry.userId === userId);
    if (!candidate) return null;
    const input = sessionQueueService.legacyDraft(sessionId, userId);
    if (!input) throw new AppError('The old queued input could not be decoded.', { code: 'LEGACY_QUEUE_INVALID', statusCode: 409 });
    const identity = (domain: string) => {
      const hash = createHash('sha256').update(JSON.stringify([domain, sessionId, userId, candidate.claimToken])).digest('hex');
      return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
    };
    // The immutable old claim value supplies a stable identity across browser and server restarts.
    const operation = await sessionQueueService.execute({ sessionId, operationId: identity('legacy-queue-operation'), clientId: identity('legacy-queue-input'), kind: 'add', input }, candidate);
    if (operation.status === 'applied' && !operation.needsReconciliation) {
      const original = sessionQueueOperationsDb.get(operation.operationId)?.before?.legacyDraft;
      if (original) sessionDraftsDb.claimQueuedMessage(original);
    }
    return operation;
  },
  async list(sessionId: string) {
    const { provider, reference } = resolve(sessionId);
    return { queuedInputs: (await provider.sessionQueue!.list(reference)).map((entry) => ({ ...entry, input: { ...entry.input, attachmentSource: { type: 'queue' as const, queuedInputId: entry.id } } })),
      operations: sessionQueueOperationsDb.list(sessionId).map((operation) => ({ ...operation, input: operation.input ? { ...operation.input, attachmentSource: { type: 'queue-operation' as const, operationId: operation.operationId } } : undefined })) };
  },

  async execute(request: QueueRequest, legacyDraft?: SessionQueueSnapshot['legacyDraft']): Promise<SessionQueueOperation> {
    const existing = existingRequest(request);
    if (existing) return existing;
    if (request.kind === 'start') throw new AppError('Queue starts must use the run dispatcher.', { code: 'QUEUE_START_REQUIRES_RUNTIME', statusCode: 409 });
    const lease = await sessionExecutionService.acquireSessionWrite(request.sessionId);
    let intentRecorded = false;
    try {
      // Another copy of this request may have completed while this writer waited for its turn.
      const completed = existingRequest(request);
      if (completed) return completed;
      const { provider, reference } = resolve(request.sessionId);
      await requireVerifiableQueue(request.sessionId);
      await providerRuntimeService.observeSession(request.sessionId);
      const beforeInputs = await provider.sessionQueue!.list(reference);
      const target = beforeInputs.find((input) => input.id === request.queuedInputId);
      if ((request.kind === 'update' || request.kind === 'remove') && !target) throw new AppError('Queued input is no longer pending.', { code: 'QUEUED_INPUT_NOT_FOUND', statusCode: 409 });
      const before: SessionQueueSnapshot = { queuedInputIds: beforeInputs.map((entry) => entry.id), targetInput: target, legacyDraft };
      const verified = request.input ? await verifySessionInput(request.input, target?.input, reference.projectPath) : undefined;
      let operation: SessionQueueOperation = { ...request, clientId: request.clientId ?? target?.clientId, input: verified ?? target?.input, status: 'submitting' };
      save(operation, before);
      intentRecorded = true;
      const onSubmitted = (receipt: ProviderSubmissionReceipt) => { sessionQueueOperationsDb.save(operation, undefined, receipt); };
      try {
        switch (request.kind) {
          case 'add': {
            const alreadyQueued = beforeInputs.find((entry) => entry.clientId === request.clientId);
            if (alreadyQueued) {
              if (!areSessionInputsEquivalent(alreadyQueued.input, request.input!)) throw new AppError('This client input ID already belongs to a different input.', { code: 'INPUT_ID_CONFLICT', statusCode: 409 });
              operation = { ...operation, queuedInputId: alreadyQueued.id };
            } else {
              const queued = await provider.sessionQueue!.add(reference, verified!, request.clientId!, onSubmitted);
              operation = { ...operation, queuedInputId: queued.id };
            }
            break;
          }
          case 'update': await provider.sessionQueue!.update(reference, request.queuedInputId!, verified!, onSubmitted); break;
          case 'remove': await provider.sessionQueue!.remove(reference, request.queuedInputId!, onSubmitted); break;
          case 'reorder': await provider.sessionQueue!.reorder(reference, request.queuedInputIds!, onSubmitted); break;
        }
      } catch (error) { operation = { ...operation, error: errorMessage(error),
        ...(error instanceof AppError ? { errorCode: error.code, errorDetails: error.details } : {}) }; }
      return await reconcile(operation);
    } catch (error) {
      if (intentRecorded) sessionExecutionService.block(request.sessionId, request.operationId, 'queue');
      throw error;
    } finally { lease.release(); }
  },

  async recover(sessionId: string, operationId: string): Promise<SessionQueueOperation> {
    const operation = sessionQueueOperationsDb.get(operationId)?.operation;
    if (!operation || operation.sessionId !== sessionId) throw new AppError('Queue operation was not found.', { code: 'OPERATION_NOT_FOUND', statusCode: 404 });
    const lease = await sessionExecutionService.acquireSessionWrite(sessionId, operationId);
    try {
      const current = sessionQueueOperationsDb.get(operationId)!.operation;
      if ((current.status === 'applied' || current.status === 'failed') && !current.needsReconciliation) return current;
      return await reconcile(current);
    } finally { lease.release(); }
  },

  async cancelUnsubmitted(sessionId: string, operationId: string, clientId: string): Promise<SessionQueueOperation> {
    const lease = await sessionExecutionService.acquireSessionWrite(sessionId);
    try {
      resolve(sessionId);
      const existing = sessionQueueOperationsDb.get(operationId)?.operation;
      if (existing) {
        if (existing.sessionId !== sessionId || existing.kind !== 'add' || existing.clientId !== clientId) throw new AppError('Queue operation ID belongs to a different request.', { code: 'OPERATION_ID_CONFLICT', statusCode: 409 });
        return existing;
      }
      return save({ sessionId, operationId, clientId, kind: 'add', status: 'failed', error: 'The request was cancelled before native submission. Its draft is retained in the browser.' });
    } finally { lease.release(); }
  },

  /** Run dispatch reserves the queue start under its existing execution lease. */
  async prepareStart(sessionId: string, operationId: string, queuedInputId: string) {
    const existing = sessionQueueOperationsDb.get(operationId)?.operation;
    if (existing) throw new AppError('This queue start was already submitted.', { code: 'QUEUE_START_ALREADY_SUBMITTED', statusCode: 409 });
    const { provider, reference } = resolve(sessionId);
    await requireVerifiableQueue(sessionId);
    const target = (await provider.sessionQueue!.list(reference)).find((input) => input.id === queuedInputId);
    if (!target) throw new AppError('Queued input was not found.', { code: 'QUEUED_INPUT_NOT_FOUND', statusCode: 409 });
    return save({ sessionId, operationId, kind: 'start', queuedInputId, clientId: target.clientId, input: target.input, status: 'submitting' });
  },
  recordStartReceipt(operation: SessionQueueOperation, receipt: ProviderSubmissionReceipt): void { sessionQueueOperationsDb.save(operation, undefined, receipt); },
  rejectStart(operationId: string, error: unknown): void {
    const stored = sessionQueueOperationsDb.get(operationId);
    if (stored) sessionQueueOperationsDb.save({ ...stored.operation, error: errorMessage(error),
      ...(error instanceof AppError ? { errorCode: error.code, errorDetails: error.details } : {}) });
  },

  async settleStart(operationId: string): Promise<SessionQueueOperation> {
    const operation = sessionQueueOperationsDb.get(operationId)?.operation;
    if (!operation) throw new AppError('Queue start receipt was not found.', { code: 'OPERATION_NOT_FOUND', statusCode: 404 });
    if ((operation.status === 'applied' || operation.status === 'failed') && !operation.needsReconciliation) return operation;
    return reconcile(operation);
  },
  restorePending(): void {
    for (const operation of sessionQueueOperationsDb.pending()) sessionExecutionService.block(operation.sessionId, operation.operationId, 'queue');
  },
};
