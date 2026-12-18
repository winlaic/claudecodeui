import { codexSessionActivities } from '@/modules/providers/list/codex/codex-session-activities.provider.js';
import { CodexInputCodec } from '@/modules/providers/list/codex/codex-input.codec.js';
import { CodexInputReceiptsReader } from '@/modules/providers/list/codex/codex-input-receipts.reader.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import type { IProviderHistoryOperations, ProviderHistoryReference, ProviderHistorySnapshot, ProviderSubmissionReceipt, SessionRestoredInput } from '@/shared/index.js';
import { AppError } from '@/shared/index.js';

import type { ThreadTurnsListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadTurnsListResponse.js';
import type { ThreadQueueListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadQueueListResponse.js';
import type { ThreadItemsListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadItemsListResponse.js';

const inputs = new CodexInputCodec();

async function inspect(rpc: CodexProtocolClient, reference: ProviderHistoryReference, targetTurnId?: string): Promise<ProviderHistorySnapshot> {
  const threadId = reference.nativeSessionId;
  const result = await rpc.call('thread/read', { threadId });
  const turnIds: string[] = [];
  let cursor: string | null = null;
  const legacy = result.thread.historyMode === 'legacy' ? (await rpc.call('thread/read', { threadId, includeTurns: true })).thread : null;
  if (legacy) turnIds.push(...legacy.turns.map((turn) => turn.id));
  else do {
    const page: ThreadTurnsListResponse = await rpc.call('thread/turns/list', { threadId, cursor, limit: 100, sortDirection: 'asc', itemsView: 'notLoaded' });
    turnIds.push(...page.data.map((turn) => turn.id));
    cursor = page.nextCursor;
  } while (cursor);
  if (targetTurnId && !turnIds.includes(targetTurnId)) throw new AppError('That turn is no longer in the conversation.', { code: 'ANCHOR_NOT_FOUND', statusCode: 409 });
  const queuedInputs: ProviderHistorySnapshot['queuedInputs'] = [];
  cursor = null;
  do {
    const queue: ThreadQueueListResponse = await rpc.call('thread/queue/list', { threadId, cursor, limit: 100 });
    queuedInputs.push(...queue.data.map((entry) => ({ id: entry.id, clientId: entry.clientUserMessageId, input: inputs.decode(entry.input, reference) })));
    cursor = queue.nextCursor;
  } while (cursor);
  let input: SessionRestoredInput | undefined;
  if (targetTurnId && legacy) {
    const user = legacy.turns.find((turn) => turn.id === targetTurnId)?.items.find((item) => item.type === 'userMessage');
    if (user?.type === 'userMessage') input = inputs.decode(user.content, reference, targetTurnId);
  } else if (targetTurnId) {
    cursor = null;
    do {
      const page: ThreadItemsListResponse = await rpc.call('thread/items/list', { threadId, turnId: targetTurnId, cursor, limit: 20, sortDirection: 'asc' });
      const user = page.data.find((entry) => entry.item.type === 'userMessage');
      if (user?.item.type === 'userMessage') { input = { ...inputs.decode(user.item.content, reference, targetTurnId), attachmentSource: { type: 'message', turnId: targetTurnId, itemId: user.item.id } }; break; }
      cursor = page.nextCursor;
    } while (cursor);
  }
  return { nativeSessionId: threadId, path: result.thread.path, turnIds,
    active: result.thread.status.type === 'active' || (await codexSessionActivities.read(reference)).some((entry) => entry.status === 'running'), canRevert: result.thread.historyMode === 'paginated',
    reason: result.thread.historyMode !== 'paginated' ? 'REQUIRES_NATIVE_MIGRATION' : undefined,
    restoredInput: input, queuedInputs };
}

/** Application operation coordination uses these native history facts and mutations, with no database access. */
export class CodexHistoryOperations implements IProviderHistoryOperations {
  readInput(reference: ProviderHistoryReference, turnId: string, itemId: string): Promise<SessionRestoredInput> {
    return codexAppServer.withConnection(async (connection) => {
      const { data } = await new CodexProtocolClient(connection).call('thread/items/read', { threadId: reference.nativeSessionId, turnId, itemIds: [itemId] });
      const entry = data.find((entry) => entry.item.id === itemId && entry.turnId === turnId);
      if (entry?.item.type !== 'userMessage') throw new AppError('The input is no longer in this conversation.', { code: 'ATTACHMENT_OWNER_NOT_FOUND', statusCode: 404 });
      return inputs.decode(entry.item.content, reference, turnId);
    });
  }
  inspect(reference: ProviderHistoryReference, targetTurnId?: string): Promise<ProviderHistorySnapshot> {
    return codexAppServer.withConnection((connection) => inspect(new CodexProtocolClient(connection), reference, targetTurnId));
  }

  hasInput(reference: ProviderHistoryReference, clientId: string): Promise<boolean> {
    return codexAppServer.withConnection((connection) => new CodexInputReceiptsReader(new CodexProtocolClient(connection)).hasInput(reference.nativeSessionId, clientId));
  }

  revert(reference: ProviderHistoryReference, targetTurnId: string, onSubmitted: (receipt: ProviderSubmissionReceipt) => void, expectedTurnIds: readonly string[]): Promise<void> {
    return codexAppServer.withConnection(async (connection) => {
      const rpc = new CodexProtocolClient(connection);
      const before = await inspect(rpc, reference, targetTurnId);
      if (before.active) throw new AppError('Stop the running turn before reverting.', { code: 'SESSION_BUSY', statusCode: 409 });
      if (!before.canRevert) throw new AppError('This conversation needs native history migration before reverting.', { code: 'REQUIRES_NATIVE_MIGRATION', statusCode: 409 });
      if (before.queuedInputs.length || before.turnIds.length !== expectedTurnIds.length
        || before.turnIds.some((id, index) => id !== expectedTurnIds[index])) {
        throw new AppError('History changed before resume.', { code: 'HISTORY_VERSION_CHANGED', statusCode: 409 });
      }
      await rpc.call('thread/resume', { threadId: reference.nativeSessionId, excludeTurns: true });
      // Another native client can append while resume is pending. The RPC has
      // no compare-and-swap parameter, so check the head immediately before writing.
      const tail = await rpc.call('thread/turns/list', {
        threadId: reference.nativeSessionId, sortDirection: 'desc', limit: 1, itemsView: 'notLoaded',
      });
      if (tail.data[0]?.id !== expectedTurnIds.at(-1)) {
        throw new AppError('History changed during resume.', { code: 'HISTORY_VERSION_CHANGED', statusCode: 409 });
      }
      await rpc.call('thread/revert', { threadId: reference.nativeSessionId, beforeTurnId: targetTurnId }, onSubmitted);
    });
  }
}
