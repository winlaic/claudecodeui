import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import type { IProviderSessionActivities, ProviderHistoryReference, ProviderSessionActivity } from '@/shared/index.js';
import { AppError } from '@/shared/index.js';

import type { Thread } from '../../../../../vendor/codex-app-server-protocol/v2/Thread.js';
import type { ThreadBackgroundTerminalsListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadBackgroundTerminalsListResponse.js';
import type { ThreadLoadedListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadLoadedListResponse.js';

async function readActivities(rpc: CodexProtocolClient, reference: ProviderHistoryReference): Promise<ProviderSessionActivity[]> {
  const activities: ProviderSessionActivity[] = [];
  const loaded = new Map<string, Thread>();
  let cursor: string | null = null;
  do {
    const page: ThreadLoadedListResponse = await rpc.call('thread/loaded/list', { cursor, limit: 100 });
    for (const id of page.data) loaded.set(id, (await rpc.call('thread/read', { threadId: id })).thread);
    cursor = page.nextCursor;
  } while (cursor);
  // Background terminal APIs address the live thread manager, so cold history reads must not call them.
  if (loaded.has(reference.nativeSessionId)) {
    cursor = null;
  do {
    const page: ThreadBackgroundTerminalsListResponse = await rpc.call('thread/backgroundTerminals/list', { threadId: reference.nativeSessionId, cursor, limit: 100 });
    activities.push(...page.data.map((terminal) => ({ id: `process:${terminal.processId}`, kind: 'terminal' as const, label: terminal.command, status: 'running' as const,
      processId: terminal.processId, cwd: terminal.cwd, cpuPercent: terminal.cpuPercent, rssKb: terminal.rssKb === null ? null : String(terminal.rssKb) })));
    cursor = page.nextCursor;
  } while (cursor);
  }
  for (const thread of loaded.values()) {
    let parent = thread.parentThreadId;
    const seen = new Set<string>();
    while (parent && parent !== reference.nativeSessionId && !seen.has(parent)) {
      seen.add(parent);
      const ancestor = loaded.get(parent) ?? (await rpc.call('thread/read', { threadId: parent })).thread;
      parent = ancestor.parentThreadId;
    }
    if (parent !== reference.nativeSessionId) continue;
    const turn = thread.status.type === 'active'
      ? (await rpc.call('thread/turns/list', { threadId: thread.id, sortDirection: 'desc', limit: 1, itemsView: 'notLoaded' })).data.find((turn) => turn.status === 'inProgress')
      : undefined;
    let terminalCursor: string | null = null;
    do {
      const terminals: ThreadBackgroundTerminalsListResponse = await rpc.call('thread/backgroundTerminals/list', { threadId: thread.id, cursor: terminalCursor, limit: 100 });
      activities.push(...terminals.data.map((terminal) => ({ id: `process:${thread.id}:${terminal.processId}`, kind: 'terminal' as const, label: terminal.command, status: 'running' as const,
        nativeSessionId: thread.id, processId: terminal.processId, cwd: terminal.cwd, cpuPercent: terminal.cpuPercent, rssKb: terminal.rssKb === null ? null : String(terminal.rssKb) })));
      terminalCursor = terminals.nextCursor;
    } while (terminalCursor);
    activities.push({ id: `agent:${thread.id}`, kind: 'agent', label: thread.name ?? thread.preview ?? thread.id,
      status: thread.status.type === 'active' ? 'running' : 'idle', nativeSessionId: thread.id, turnId: turn?.id, cwd: thread.cwd });
  }
  return activities;
}

/** Provider session activity service consumes authoritative terminals and loaded agent lineage, without inferring tasks from filenames. */
class CodexSessionActivities implements IProviderSessionActivities {
  read(reference: ProviderHistoryReference): Promise<ProviderSessionActivity[]> { return codexAppServer.withConnection((connection) => readActivities(new CodexProtocolClient(connection), reference)); }
  stop(reference: ProviderHistoryReference, activityId: string): Promise<boolean> {
    return codexAppServer.withConnection(async (connection) => {
      const rpc = new CodexProtocolClient(connection);
      const target = (await readActivities(rpc, reference)).find((activity) => activity.id === activityId);
      if (!target) throw new AppError('The task is no longer owned by this conversation.', { code: 'ACTIVITY_NOT_FOUND', statusCode: 404 });
      if (target.kind === 'terminal') return (await rpc.call('thread/backgroundTerminals/terminate', { threadId: target.nativeSessionId ?? reference.nativeSessionId, processId: target.processId! })).terminated;
      if (!target.turnId) return false;
      await rpc.call('turn/interrupt', { threadId: target.nativeSessionId!, turnId: target.turnId });
      return true;
    });
  }
}

/** Codex provider registry and runtime expose the same native activity implementation to routes and existing task controls. */
export const codexSessionActivities = new CodexSessionActivities();
