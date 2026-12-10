import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';

import type { ThreadItemsListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadItemsListResponse.js';

/** Runtime steering and history-operation recovery verify native acceptance by client input identity. */
export class CodexInputReceiptsReader {
  constructor(private readonly rpc: CodexProtocolClient) {}

  async hasInput(threadId: string, clientId: string, turnId?: string): Promise<boolean> {
    return Boolean(await this.findTurn(threadId, clientId, turnId));
  }

  async findTurn(threadId: string, clientId: string, turnId?: string): Promise<string | null> {
    let cursor: string | null = null;
    do {
      const page: ThreadItemsListResponse = await this.rpc.call('thread/items/list', { threadId, turnId, cursor, limit: 100, sortDirection: 'desc' });
      const accepted = page.data.find(({ item }) => item.type === 'userMessage' && item.clientId === clientId);
      if (accepted) return accepted.turnId;
      cursor = page.nextCursor;
    } while (cursor);
    return null;
  }
}
