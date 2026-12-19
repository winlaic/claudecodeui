import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import { projectCodexItem, projectStoredCodexItem } from '@/modules/providers/list/codex/codex-item.projector.js';
import type { IProviderSessionSearch, ProviderHistoryReference, ProviderSessionSearchPage, ProviderSessionSearchMatch, NormalizedMessage } from '@/shared/index.js';

import type { ThreadItem } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadItem.js';
import type { ThreadItemsListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadItemsListResponse.js';

function projectMatch(item: ThreadItem, turnId: string, reference: ProviderHistoryReference): ProviderSessionSearchMatch | null {
  const rows = projectCodexItem(item, { sessionId: null, threadId: reference.nativeSessionId, turnId });
  const text = rows.flatMap((row) => [row.content, row.displayText, row.summary, typeof row.toolInput === 'string' ? row.toolInput : row.toolInput ? JSON.stringify(row.toolInput) : undefined]).filter(Boolean).join('\n');
  if (!text.trim()) return null;
  return { turnId, itemId: item.id, messageId: rows[0]?.id ?? item.id, text, role: rows[0]?.role ?? 'tool', timestamp: rows[0]?.timestamp };
}

/** Provider registry exposes native message occurrence lookup and bounded projected tool-output search. */
export class CodexSessionSearchProvider implements IProviderSessionSearch {
  search(reference: ProviderHistoryReference, query: string, scope: 'messages' | 'all', cursor?: string, signal?: AbortSignal): Promise<ProviderSessionSearchPage> {
    return codexAppServer.withConnection(async (connection) => {
      const rpc = new CodexProtocolClient(connection);
      if (scope === 'messages') {
        const page = await rpc.call('thread/searchOccurrences', { threadId: reference.nativeSessionId, searchTerm: query, cursor, limit: 50 });
        const matches: ProviderSessionSearchMatch[] = [];
        for (const occurrence of page.data) {
          signal?.throwIfAborted();
          const saved = await rpc.call('thread/items/read', { threadId: reference.nativeSessionId, turnId: occurrence.turnId, itemIds: [occurrence.itemId] });
          const entry = saved.data.find((entry) => entry.item.id === occurrence.itemId);
          const match = entry && projectMatch(entry.item, occurrence.turnId, reference);
          if (match) matches.push({ ...match, turnCursor: occurrence.turnCursor });
        }
        return { matches, cursor: page.nextCursor };
      }
      const page = await rpc.call('thread/items/list', { threadId: reference.nativeSessionId, cursor, limit: 50, sortDirection: 'asc' });
      signal?.throwIfAborted();
      return { matches: page.data.flatMap((entry) => {
        const match = projectMatch(entry.item, entry.turnId, reference);
        return match?.text.toLowerCase().includes(query.toLowerCase()) ? [match] : [];
      }), cursor: page.nextCursor };
    }, signal);
  }
  readTurn(reference: ProviderHistoryReference, turnId: string): Promise<NormalizedMessage[]> {
    return codexAppServer.withConnection(async (connection) => {
      const rpc = new CodexProtocolClient(connection); const messages: NormalizedMessage[] = []; let cursor: string | null = null;
      do {
        const page: ThreadItemsListResponse = await rpc.call('thread/items/list', { threadId: reference.nativeSessionId, turnId, cursor, limit: 100, sortDirection: 'asc' });
        messages.push(...(await Promise.all(page.data.map((entry) => projectStoredCodexItem(entry.item, { sessionId: null, threadId: reference.nativeSessionId, turnId, timestamp: new Date(entry.completedAtMs ?? entry.startedAtMs ?? Date.now()).toISOString() })))).flat());
        cursor = page.nextCursor;
      } while (cursor);
      return messages;
    });
  }
}
