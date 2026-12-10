import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import { codexThreadObserver } from '@/modules/providers/list/codex/codex-thread-observer.service.js';
import { CodexInputReceiptsReader } from '@/modules/providers/list/codex/codex-input-receipts.reader.js';
import type { AnyRecord, CodexAppServerConnection, ProviderNativeRunRequest, ProviderSubmissionReceipt } from '@/shared/index.js';
import { AppError } from '@/shared/index.js';

async function startCompaction(connection: CodexAppServerConnection, threadId: string, signal: AbortSignal, submitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<string> {
  const rpc = new CodexProtocolClient(connection);
  let resolve!: (id: string) => void; let reject!: (error: Error) => void;
  const started = new Promise<string>((done, fail) => { resolve = done; reject = fail; }); void started.catch(() => {});
  // compact/start has an empty ACK. Only a native compaction item proves which turn belongs to this operation.
  const stop = connection.onNotification((method, raw) => {
    const event = raw as AnyRecord;
    if (event.threadId === threadId && method === 'item/started' && event.item?.type === 'contextCompaction' && typeof event.turnId === 'string') resolve(event.turnId);
  });
  const aborted = () => reject(new AppError('Compaction was cancelled before turn acceptance.', { code: 'CODEX_APP_SERVER_ABORTED', statusCode: 499 }));
  const exited = connection.onExit((reason) => reject(new Error(reason)));
  const timeout = setTimeout(() => reject(new AppError('The compaction turn needs reconciliation.', { code: 'CODEX_APP_SERVER_TIMEOUT', statusCode: 504 })), 30_000);
  signal.addEventListener('abort', aborted, { once: true });
  try { await rpc.call('thread/compact/start', { threadId }, submitted); return await started; }
  finally { clearTimeout(timeout); signal.removeEventListener('abort', aborted); stop(); exited(); }
}

/** Main runtime delegates native queue, review and compaction submission identity to this protocol boundary. */
export async function submitCodexNativeTurn(connection: CodexAppServerConnection, threadId: string, request: ProviderNativeRunRequest, options: AnyRecord, signal: AbortSignal): Promise<string> {
  const rpc = new CodexProtocolClient(connection);
  const submitted = typeof options.onInputSubmitted === 'function' ? options.onInputSubmitted : undefined;
  if (request.kind === 'compact') return startCompaction(connection, threadId, signal, submitted);
  if (request.kind === 'review') return (await rpc.call('review/start', { threadId, target: request.target, delivery: 'inline' }, submitted)).turn.id;
  try { return (await rpc.call('thread/queue/start', { threadId, queuedSubmissionId: request.queuedInputId }, submitted)).turn.id; }
  catch (error) {
    // Resume may consume this exact queued input before explicit start reaches the engine.
    const turnId = typeof options.messageId === 'string' ? codexThreadObserver.inputTurn(connection, threadId, options.messageId) ?? await new CodexInputReceiptsReader(rpc).findTurn(threadId, options.messageId) : null;
    if (!turnId) throw error;
    return turnId;
  }
}
