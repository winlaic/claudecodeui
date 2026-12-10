import { CodexInputReceiptsReader } from '@/modules/providers/list/codex/codex-input-receipts.reader.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import { projectCodexItem } from '@/modules/providers/list/codex/codex-item.projector.js';
import type { IProviderHistoryOperations } from '@/shared/interfaces.js';
import type { ProviderHistoryReference, ProviderHistorySnapshot, SessionRestoredInput } from '@/shared/types.js';
import { AppError } from '@/shared/utils.js';

import type { ThreadTurnsListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadTurnsListResponse.js';
import type { ThreadQueueListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadQueueListResponse.js';
import type { ThreadItemsListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadItemsListResponse.js';
import type { UserInput } from '../../../../../vendor/codex-app-server-protocol/v2/UserInput.js';

function restoredInput(input: UserInput[], reference: ProviderHistoryReference, turnId: string): SessionRestoredInput {
  const projected = projectCodexItem({ type: 'userMessage', id: 'restore-input', clientId: null, content: input }, {
    sessionId: null, threadId: reference.nativeSessionId, turnId, primaryInput: true,
  })[0];
  return { content: projected?.content ?? '', images: projected?.images, files: projected?.files };
}

async function inspect(rpc: CodexProtocolClient, reference: ProviderHistoryReference, targetTurnId?: string): Promise<ProviderHistorySnapshot> {
  const threadId = reference.nativeSessionId;
  const result = await rpc.call('thread/read', { threadId });
  const turnIds: string[] = [];
  let cursor: string | null = null;
  do {
    const page: ThreadTurnsListResponse = await rpc.call('thread/turns/list', { threadId, cursor, limit: 100, sortDirection: 'asc', itemsView: 'notLoaded' });
    turnIds.push(...page.data.map((turn) => turn.id));
    cursor = page.nextCursor;
  } while (cursor);
  if (targetTurnId && !turnIds.includes(targetTurnId)) throw new AppError('That turn is no longer in the conversation.', { code: 'ANCHOR_NOT_FOUND', statusCode: 409 });
  const queuedInputs: ProviderHistorySnapshot['queuedInputs'] = [];
  cursor = null;
  do {
    const queue: ThreadQueueListResponse = await rpc.call('thread/queue/list', { threadId, cursor, limit: 100 });
    queuedInputs.push(...queue.data.map((entry) => ({ id: entry.id, clientId: entry.clientUserMessageId, input: restoredInput(entry.input, reference, '') })));
    cursor = queue.nextCursor;
  } while (cursor);
  let input: SessionRestoredInput | undefined;
  if (targetTurnId) {
    cursor = null;
    do {
      const page: ThreadItemsListResponse = await rpc.call('thread/items/list', { threadId, turnId: targetTurnId, cursor, limit: 20, sortDirection: 'asc' });
      const user = page.data.find((entry) => entry.item.type === 'userMessage');
      if (user?.item.type === 'userMessage') { input = restoredInput(user.item.content, reference, targetTurnId); break; }
      cursor = page.nextCursor;
    } while (cursor);
  }
  return { nativeSessionId: threadId, path: result.thread.path, turnIds,
    active: result.thread.status.type === 'active', canRevert: result.thread.historyMode === 'paginated',
    reason: result.thread.historyMode !== 'paginated' ? 'REQUIRES_NATIVE_MIGRATION' : undefined,
    restoredInput: input, queuedInputs };
}

/** Application operation coordination uses these native history facts and mutations, with no database access. */
export class CodexHistoryOperations implements IProviderHistoryOperations {
  inspect(reference: ProviderHistoryReference, targetTurnId?: string): Promise<ProviderHistorySnapshot> {
    return codexAppServer.withConnection((connection) => inspect(new CodexProtocolClient(connection), reference, targetTurnId));
  }

  hasInput(reference: ProviderHistoryReference, clientId: string): Promise<boolean> {
    return codexAppServer.withConnection((connection) => new CodexInputReceiptsReader(new CodexProtocolClient(connection)).hasInput(reference.nativeSessionId, clientId));
  }

  revert(reference: ProviderHistoryReference, targetTurnId: string): Promise<ProviderHistorySnapshot> {
    return codexAppServer.withConnection(async (connection) => {
      const rpc = new CodexProtocolClient(connection);
      const before = await inspect(rpc, reference, targetTurnId);
      if (before.active) throw new AppError('Stop the running turn before reverting.', { code: 'SESSION_BUSY', statusCode: 409 });
      if (!before.canRevert) throw new AppError('This conversation needs native history migration before reverting.', { code: 'REQUIRES_NATIVE_MIGRATION', statusCode: 409 });
      await rpc.call('thread/resume', { threadId: reference.nativeSessionId, excludeTurns: true });
      await rpc.call('thread/revert', { threadId: reference.nativeSessionId, beforeTurnId: targetTurnId });
      return inspect(rpc, reference);
    });
  }
}
