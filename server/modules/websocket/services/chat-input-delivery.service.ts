import { sessionExecutionService } from '@/modules/providers/index.js';
import { chatRunRegistry, onRunChanged } from '@/modules/websocket/services/chat-run-registry.service.js';
import type { ChatTurnDispatchResult } from '@/shared/index.js';
import { AppError } from '@/shared/index.js';

type InputDelivery = {
  sessionId: string;
  messageId: string;
  reconcile: boolean;
  hasInput(): Promise<boolean | null>;
  steer(): Promise<boolean>;
  start(): Promise<ChatTurnDispatchResult>;
};

/** Chat gateway serializes delivery decisions per session, while native runtimes keep execution/receipt ownership. */
export function createChatInputDeliveryCoordinator() {
  const pending = new Map<string, Promise<'accepted' | 'delivered'>>();
  const tails = new Map<string, Promise<unknown>>();
  const execute = async (input: InputDelivery): Promise<'accepted' | 'delivered'> => {
    // Observe before any asynchronous decision so a completion/next-turn event cannot be missed.
    let revision = 0;
    let waiter: (() => void) | null = null;
    const changed = (sessionId: string) => { if (sessionId === input.sessionId) { revision++; waiter?.(); waiter = null; } };
    const stopRun = onRunChanged(changed);
    const stopIdle = sessionExecutionService.onIdle(changed);
    const wait = (observed: number) => observed !== revision ? Promise.resolve() : new Promise<void>(resolve => { waiter = resolve; });
    try {
      if (input.reconcile) {
        const received = await input.hasInput();
        if (received) return 'delivered';
        if (received === null) throw new AppError('The input receipt needs reconciliation.', { code: 'STEER_UNKNOWN', statusCode: 409 });
      }
      for (;;) {
        const observed = revision;
        if (chatRunRegistry.isProcessing(input.sessionId)) {
          if (await input.steer()) return 'accepted';
          // A rejected turn may still be completing or the next one may be starting.
          // Wait for actual state progress, never a delay or a retry counter.
          if (chatRunRegistry.isProcessing(input.sessionId)) await wait(observed);
          continue;
        }
        if (await input.hasInput()) return 'delivered';
        const result = await input.start();
        if (result.started && !result.error) return result.delivered ? 'delivered' : 'accepted';
        if (!result.deferred || (result.errorCode && result.errorCode !== 'SESSION_BUSY')) throw new AppError(result.error || 'The message could not be submitted.', { code: result.errorCode || 'STEER_FAILED', statusCode: 409, details: result.errorDetails });
        await wait(observed);
      }
    } finally { stopRun(); stopIdle(); waiter = null; }
  };
  return { deliver(input: InputDelivery): Promise<'accepted' | 'delivered'> {
    const key = JSON.stringify([input.sessionId, input.messageId]);
    const existing = pending.get(key);
    if (existing) return existing;
    const previous = tails.get(input.sessionId) ?? Promise.resolve();
    const task = previous.catch(() => {}).then(() => execute(input));
    pending.set(key, task); tails.set(input.sessionId, task);
    const finish = () => { if (pending.get(key) === task) pending.delete(key); if (tails.get(input.sessionId) === task) tails.delete(input.sessionId); };
    void task.then(finish, finish);
    return task;
  } };
}

/** Gateway admits an idle turn through dispatchRun, releasing delivery ordering when native acceptance arrives. */
export function submitChatInputTurn(dispatch: (callbacks: {
  onTurnAccepted(): void;
  onInputSubmitted(): void;
  onTurnRejected(error: unknown, attempted: boolean): void;
}) => Promise<ChatTurnDispatchResult>): Promise<ChatTurnDispatchResult> {
  return new Promise((resolve, reject) => {
    let accepted = false;
    let failure: { error: unknown; attempted: boolean } | null = null;
    const accept = () => { accepted = true; resolve({ started: true, error: null }); };
    void dispatch({ onTurnAccepted: accept, onInputSubmitted: accept, onTurnRejected: (error, attempted) => { failure = { error, attempted }; } })
      .then(result => {
        if (accepted) return;
        if (failure) { resolve({ started: false, error: failure.error instanceof Error ? failure.error.message : String(failure.error),
          errorCode: failure.attempted ? 'STEER_UNKNOWN' : failure.error instanceof AppError ? failure.error.code : 'STEER_FAILED',
          errorDetails: failure.error instanceof AppError ? failure.error.details : undefined }); return; }
        resolve({ ...result, delivered: result.started && !result.error });
      }, reject);
  });
}
