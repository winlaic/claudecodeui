import type { SessionExecutionLease } from '@/shared/index.js';
import { AppError } from '@/shared/index.js';

const active = new Map<string, SessionExecutionLease>();
const sessionWrites = new Map<string, number>();
const writeTails = new Map<string, Promise<void>>();
const unresolved = new Map<string, Map<string, { operationId: string; kind: 'history' | 'queue' | 'metadata' | 'fork' | 'native-run' | 'migration' }>>();
const idleListeners = new Set<(sessionId: string) => void>();

function signalIdle(sessionId: string): void {
  if (active.has(sessionId) || sessionWrites.has(sessionId) || unresolved.has(sessionId)) return;
  for (const listener of idleListeners) queueMicrotask(() => listener(sessionId));
}

function assertResolved(sessionId: string): void {
  const pending = unresolved.get(sessionId)?.values().next().value;
  if (pending) throw new AppError('A session operation must be reconciled before continuing.', {
    code: pending.kind === 'history' ? 'HISTORY_OPERATION_UNRESOLVED' : pending.kind === 'queue' ? 'QUEUE_SUBMISSION_UNRESOLVED' : pending.kind === 'migration' ? 'MIGRATION_OPERATION_UNRESOLVED' : pending.kind === 'native-run' ? 'NATIVE_OPERATION_UNRESOLVED' : pending.kind === 'fork' ? 'FORK_OPERATION_UNRESOLVED' : 'METADATA_OPERATION_UNRESOLVED', statusCode: 409,
    details: { operationId: pending.operationId, kind: pending.kind },
  });
}

function createLease(sessionId: string, kind: SessionExecutionLease['kind']): SessionExecutionLease {
  if (active.has(sessionId) || sessionWrites.has(sessionId)) throw new AppError('This conversation already has an active operation.', { code: 'SESSION_BUSY', statusCode: 409 });
  const lease: SessionExecutionLease = { sessionId, kind, release() {
    if (active.get(sessionId) !== lease) return;
    active.delete(sessionId);
    signalIdle(sessionId);
  } };
  active.set(sessionId, lease);
  return lease;
}

/** Runtime, chat gateway, queue and history coordination share one application admission authority. */
export const sessionExecutionService = {
  sessionWriteAvailable(sessionId: string): boolean { return active.get(sessionId)?.kind !== 'mutation' && !unresolved.has(sessionId); },
  isBusy(sessionId: string): boolean { return active.has(sessionId) || sessionWrites.has(sessionId) || unresolved.has(sessionId); },
  onIdle(listener: (sessionId: string) => void): () => void { idleListeners.add(listener); return () => { idleListeners.delete(listener); }; },
  acquire(sessionId: string, kind: SessionExecutionLease['kind']): SessionExecutionLease {
    assertResolved(sessionId);
    return createLease(sessionId, kind);
  },
  /** Queue writes may coexist with a main turn, but exclude history mutation and its admission. */
  async acquireSessionWrite(sessionId: string, recoveryOperationId?: string, recoveryKind: 'queue' | 'metadata' | 'fork' | 'native-run' | 'migration' = 'queue'): Promise<{ release(): void }> {
    const assertWritable = () => {
      if (!recoveryOperationId || !unresolved.get(sessionId)?.has(`${recoveryKind}:${recoveryOperationId}`)) assertResolved(sessionId);
    };
    assertWritable();
    if (active.get(sessionId)?.kind === 'mutation') throw new AppError('History is being changed. Wait before changing the queue.', { code: 'SESSION_BUSY', statusCode: 409 });
    const previous = writeTails.get(sessionId) ?? Promise.resolve();
    let unlock!: () => void;
    const pending = new Promise<void>((resolve) => { unlock = resolve; });
    writeTails.set(sessionId, pending);
    sessionWrites.set(sessionId, (sessionWrites.get(sessionId) ?? 0) + 1);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const remaining = (sessionWrites.get(sessionId) ?? 1) - 1;
      if (remaining) sessionWrites.set(sessionId, remaining); else sessionWrites.delete(sessionId);
      if (writeTails.get(sessionId) === pending) writeTails.delete(sessionId);
      unlock(); signalIdle(sessionId);
    };
    await previous;
    try { assertWritable(); return { release }; }
    catch (error) { release(); throw error; }
  },
  /** Read-only history recovery enters its blocked session without overlapping a run or another recovery. */
  acquireRecovery(sessionId: string, operationId: string): SessionExecutionLease {
    const pending = unresolved.get(sessionId);
    if (pending && !pending.has(`history:${operationId}`)) throw new AppError('A different operation is unresolved.', { code: 'HISTORY_OPERATION_UNRESOLVED', statusCode: 409 });
    return createLease(sessionId, 'mutation');
  },
  assertOwned(sessionId: string, lease: SessionExecutionLease): void {
    if (active.get(sessionId) !== lease) throw new AppError('The conversation execution lease is no longer valid.', { code: 'INVALID_SESSION_LEASE', statusCode: 409 });
  },
  block(sessionId: string, operationId: string, kind: 'history' | 'queue' | 'metadata' | 'fork' | 'native-run' | 'migration' = 'history'): void {
    const pending = unresolved.get(sessionId) ?? new Map();
    pending.set(`${kind}:${operationId}`, { operationId, kind }); unresolved.set(sessionId, pending);
  },
  unblock(sessionId: string, operationId: string, kind: 'history' | 'queue' | 'metadata' | 'fork' | 'native-run' | 'migration' = 'history'): void {
    const pending = unresolved.get(sessionId);
    pending?.delete(`${kind}:${operationId}`);
    if (!pending?.size) unresolved.delete(sessionId);
    signalIdle(sessionId);
  },
  unresolvedOperation(sessionId: string): string | undefined { return unresolved.get(sessionId)?.values().next().value?.operationId; },
};
