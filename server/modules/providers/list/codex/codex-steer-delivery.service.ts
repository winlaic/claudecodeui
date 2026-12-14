import { CodexInputReceiptsReader } from '@/modules/providers/list/codex/codex-input-receipts.reader.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import type { AnyRecord, CodexAppServerConnection } from '@/shared/index.js';
import { AppError } from '@/shared/index.js';

type Attempt = { turnId: string; status: 'pending' | 'accepted' | 'unknown'; promise: Promise<boolean> };
// Receipt identity survives a native turn change; concurrent calls share the same attempt.
const connections = new WeakMap<CodexAppServerConnection, Map<string, Attempt>>();

/** Codex runtime delegates native turn transitions and uncertain input receipts to this boundary. */
export function submitCodexSteer(connection: CodexAppServerConnection, threadId: string, initialTurnId: string, messageId: string,
  input: unknown[], onTurn: (turnId: string | null) => void): Promise<boolean> {
  let attempts = connections.get(connection);
  if (!attempts) { attempts = new Map(); connections.set(connection, attempts); }
  const key = JSON.stringify([threadId, messageId]);
  const previous = attempts.get(key);
  if (previous && (previous.status === 'pending' || previous.turnId === initialTurnId)) return previous.promise;
  const rpc = new CodexProtocolClient(connection);
  const receipts = new CodexInputReceiptsReader(rpc);
  const attempt: Attempt = { turnId: initialTurnId, status: 'pending', promise: Promise.resolve(false) };
  attempt.promise = (async () => {
    // A replay on a later turn must first exclude a delayed receipt from its previous attempt.
    if (previous && await receipts.hasInput(threadId, messageId)) return true;
    for (;;) {
      try {
        const result = await connection.call('turn/steer', { threadId, expectedTurnId: attempt.turnId, clientUserMessageId: messageId, input }) as AnyRecord;
        if (typeof result.turnId === 'string' && result.turnId) return true;
        throw new AppError('The native input acknowledgement needs reconciliation.', { code: 'STEER_UNKNOWN', statusCode: 409 });
      } catch (error) {
        try { if (await receipts.hasInput(threadId, messageId)) return true; }
        catch { throw new AppError('The input receipt could not be confirmed.', { code: 'STEER_UNKNOWN', statusCode: 409 }); }
        if (!(error instanceof AppError) || error.code !== 'CODEX_APP_SERVER_ERROR') {
          throw new AppError('The input receipt needs reconciliation.', { code: 'STEER_UNKNOWN', statusCode: 409 });
        }
        // Only a definitive native rejection permits trying another turn or an idle send.
        const state = await rpc.call('thread/read', { threadId });
        const page = await rpc.call('thread/turns/list', { threadId, sortDirection: 'desc', limit: 1, itemsView: 'notLoaded' });
        const active = page.data.find(turn => turn.status === 'inProgress');
        if (state.thread?.status?.type === 'idle' && !active) { onTurn(null); return false; }
        // A definitively rejected input may wait for readiness/completion at
        // the gateway. No unconfirmed input is replayed on this path.
        if (!active || active.id === attempt.turnId) return false;
        attempt.turnId = active.id;
        onTurn(active.id);
      }
    }
  })();
  attempts.set(key, attempt);
  void attempt.promise.then(accepted => {
    attempt.status = accepted ? 'accepted' : 'unknown';
    if (!accepted && attempts.get(key) === attempt) attempts.delete(key);
  }, error => {
    attempt.status = 'unknown';
    if (!(error instanceof AppError) || error.code !== 'STEER_UNKNOWN') {
      if (attempts.get(key) === attempt) attempts.delete(key);
    }
  });
  return attempt.promise;
}
