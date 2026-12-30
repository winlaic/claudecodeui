import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import { projectCodexItem } from '@/modules/providers/list/codex/codex-item.projector.js';
import type { IProviderSubagentHistory, ProviderHistoryReference, NativeSubagentHistoryAnchor, NativeSubagentHistoryPage, SubagentActivity, NormalizedMessage } from '@/shared/index.js';
import { AppError, truncateSubagentActivity } from '@/shared/index.js';

import type { ThreadItemsListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadItemsListResponse.js';

// Both protocol generations identify a child in an item retained in the parent's history.
function referencesChild(item: ThreadItemsListResponse['data'][number]['item'] | undefined, childId: string) {
  return item?.type === 'subAgentActivity' ? item.agentThreadId === childId
    : item?.type === 'collabAgentToolCall' && item.receiverThreadIds.includes(childId);
}

async function sourceThread(rpc: CodexProtocolClient, rootId: string, sourceId: string): Promise<string> {
  if (rootId === sourceId) return rootId;
  const lineage = new Set<string>(); let current: string | null = rootId;
  while (current && !lineage.has(current)) { lineage.add(current); current = (await rpc.call('thread/read', { threadId: current })).thread.forkedFromId; }
  // A fork shares ancestor item identities, but its own effective prefix still decides whether the spawn exists.
  if (lineage.has(sourceId)) return rootId;
  const seen = new Set<string>(); current = sourceId; let topChild = sourceId;
  while (current && !lineage.has(current) && !seen.has(current)) { seen.add(current); topChild = current; current = (await rpc.call('thread/read', { threadId: current })).thread.parentThreadId; }
  if (!current || !lineage.has(current)) throw new AppError('The source thread does not belong to this conversation.', { code: 'SUBAGENT_OWNER_MISMATCH', statusCode: 404 });
  let cursor: string | null = null;
  do {
    const page: ThreadItemsListResponse = await rpc.call('thread/items/list', { threadId: rootId, cursor, limit: 100 });
    if (page.data.some((row) => referencesChild(row.item, topChild))) return sourceId;
    cursor = page.nextCursor;
  } while (cursor);
  throw new AppError('The spawning turn is no longer in the current history.', { code: 'SUBAGENT_OWNER_MISMATCH', statusCode: 409 });
}
function activityFromRows(rows: NormalizedMessage[]): SubagentActivity[] {
  return rows.flatMap<SubagentActivity>((row) => {
    if (row.kind === 'tool_use') return [{ id: row.id, kind: 'tool', timestamp: row.timestamp, toolId: row.toolId, toolName: row.toolName, toolInput: row.toolInput, toolResult: row.toolResult }];
    if (row.kind === 'thinking') return [{ id: row.id, kind: 'thinking', timestamp: row.timestamp, content: row.content }];
    return row.role === 'assistant' && row.content ? [{ id: row.id, kind: 'text', timestamp: row.timestamp, content: row.content }] : [];
  }).map(truncateSubagentActivity);
}

/** Provider registry exposes source-validated native child timelines, loaded only when a Task panel opens. */
export class CodexSubagentHistoryProvider implements IProviderSubagentHistory {
  readPage(reference: ProviderHistoryReference, anchor: NativeSubagentHistoryAnchor, cursor?: string): Promise<NativeSubagentHistoryPage> {
    return codexAppServer.withConnection(async (connection) => {
      const rpc = new CodexProtocolClient(connection);
      const owner = await sourceThread(rpc, reference.nativeSessionId, anchor.sourceThreadId);
      const source = await rpc.call('thread/items/read', { threadId: owner, turnId: anchor.sourceTurnId, itemIds: [anchor.sourceItemId] });
      const item = source.data.find((entry) => entry.item.id === anchor.sourceItemId)?.item;
      if (!referencesChild(item, anchor.childThreadId)) throw new AppError('This child does not belong to the selected spawn.', { code: 'SUBAGENT_OWNER_MISMATCH', statusCode: 404 });
      const child = (await rpc.call('thread/read', { threadId: anchor.childThreadId })).thread;
      let status: NativeSubagentHistoryPage['status'] = child.status.type === 'active' ? 'running' : 'stopped';
      if (child.historyMode === 'legacy') {
        const saved = (await rpc.call('thread/read', { threadId: child.id, includeTurns: true })).thread;
        const last = saved.turns.at(-1);
        if (status !== 'running') status = last?.status === 'completed' ? 'completed' : last?.status === 'failed' ? 'failed' : 'stopped';
        const activity = activityFromRows(saved.turns.flatMap((turn) => turn.items.flatMap((entry) => projectCodexItem(entry, { sessionId: null, threadId: child.id, turnId: turn.id }))));
        const offset = cursor ? Number(cursor) : 0; const end = Math.max(0, activity.length - offset); const start = Math.max(0, end - 100);
        return { status, activity: activity.slice(start, end), cursor: start ? String(offset + end - start) : null };
      }
      if (status !== 'running') {
        const latest = (await rpc.call('thread/turns/list', { threadId: child.id, limit: 1, sortDirection: 'desc', itemsView: 'notLoaded' })).data[0];
        status = latest?.status === 'completed' ? 'completed' : latest?.status === 'failed' ? 'failed' : 'stopped';
      }
      const page = await rpc.call('thread/items/list', { threadId: child.id, cursor, limit: 100, sortDirection: 'desc' });
      return { status, activity: activityFromRows([...page.data].reverse().flatMap((row) => projectCodexItem(row.item, { sessionId: null, threadId: child.id, turnId: row.turnId }))), cursor: page.nextCursor };
    });
  }
}
