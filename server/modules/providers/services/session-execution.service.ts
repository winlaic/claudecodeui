import type { SessionExecutionLease } from '@/shared/types.js';
import { AppError } from '@/shared/utils.js';

const active = new Map<string, SessionExecutionLease>();
const unresolved = new Map<string, string>();
const idleListeners = new Set<(sessionId: string) => void>();

function createLease(sessionId: string, kind: SessionExecutionLease['kind']): SessionExecutionLease {
  if (active.has(sessionId)) throw new AppError('This conversation already has an active operation.', { code: 'SESSION_BUSY', statusCode: 409 });
  const lease: SessionExecutionLease = { sessionId, kind, release() {
    if (active.get(sessionId) !== lease) return;
    active.delete(sessionId);
    if (!unresolved.has(sessionId)) for (const listener of idleListeners) queueMicrotask(() => listener(sessionId));
  } };
  active.set(sessionId, lease);
  return lease;
}

/** Runtime, chat gateway and history operations share one application admission authority. */
export const sessionExecutionService = {
  isBusy(sessionId: string): boolean { return active.has(sessionId) || unresolved.has(sessionId); },
  onIdle(listener: (sessionId: string) => void): () => void { idleListeners.add(listener); return () => { idleListeners.delete(listener); }; },
  acquire(sessionId: string, kind: SessionExecutionLease['kind']): SessionExecutionLease {
    if (unresolved.has(sessionId)) throw new AppError('A history operation must be reconciled before continuing.', {
      code: 'HISTORY_OPERATION_UNRESOLVED', statusCode: 409, details: { operationId: unresolved.get(sessionId) },
    });
    return createLease(sessionId, kind);
  },
  /** Read-only reconciliation may enter a blocked session, but cannot overlap a run or another recovery. */
  acquireRecovery(sessionId: string, operationId: string): SessionExecutionLease {
    if (unresolved.has(sessionId) && unresolved.get(sessionId) !== operationId) throw new AppError('A different operation is unresolved.', { code: 'HISTORY_OPERATION_UNRESOLVED', statusCode: 409 });
    return createLease(sessionId, 'mutation');
  },
  assertOwned(sessionId: string, lease: SessionExecutionLease): void {
    if (active.get(sessionId) !== lease) throw new AppError('The conversation execution lease is no longer valid.', { code: 'INVALID_SESSION_LEASE', statusCode: 409 });
  },
  block(sessionId: string, operationId: string): void { unresolved.set(sessionId, operationId); },
  unblock(sessionId: string, operationId: string): void { if (unresolved.get(sessionId) === operationId) unresolved.delete(sessionId); },
  unresolvedOperation(sessionId: string): string | undefined { return unresolved.get(sessionId); },
};
