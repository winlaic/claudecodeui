import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import type { IProviderSessionRuns, ProviderHistoryReference, ProviderNativeTurnState } from '@/shared/index.js';

import type { ThreadTurnsListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadTurnsListResponse.js';

/** Provider registry exposes authoritative turn status for durable review and compaction recovery. */
export class CodexSessionRunsProvider implements IProviderSessionRuns {
  readTurn(reference: ProviderHistoryReference, turnId: string): Promise<ProviderNativeTurnState | null> {
    return codexAppServer.withConnection(async (connection) => {
      const rpc = new CodexProtocolClient(connection); let cursor: string | null = null;
      do {
        const page: ThreadTurnsListResponse = await rpc.call('thread/turns/list', { threadId: reference.nativeSessionId, cursor, limit: 100, sortDirection: 'desc', itemsView: 'notLoaded' });
        const turn = page.data.find((entry) => entry.id === turnId);
        if (turn) return { turnId, status: turn.status, error: turn.error?.message };
        cursor = page.nextCursor;
      } while (cursor);
      return null;
    });
  }
}
