import { createCodexMainEvents } from '@/modules/providers/list/codex/codex-main-events.js';
import { attachCodexPermissions } from '@/modules/providers/list/codex/codex-main-permissions.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import { createNormalizedMessage } from '@/shared/index.js';
import type { AnyRecord, CodexAppServerConnection, NormalizedMessage, ProviderRuntimeContext, ProviderRuntimeWriter, BackgroundTaskSummary } from '@/shared/index.js';

import type { CollabAgentTool } from '../../../../../vendor/codex-app-server-protocol/v2/CollabAgentTool.js';

type ChildSource = {
  sourceTurnId: string; toolId: string; writer: ProviderRuntimeWriter; context: ProviderRuntimeContext;
  currentVersion: () => number | undefined;
};
type ChildTurn = { source: ChildSource; writer: ProviderRuntimeWriter; projector: ReturnType<typeof createCodexMainEvents> };
type ChildBinding = {
  rootThreadId: string; source: ChildSource; nextSource?: ChildSource; turnId: string | null;
  turns: Map<string, ChildTurn>; commands: Map<string, { summary: BackgroundTaskSummary; release(): void }>;
  revision: number; stopped: boolean; stop(): void;
};
const children = new WeakMap<CodexAppServerConnection, Map<string, ChildBinding>>();

function turnProjection(sessionId: string, childId: string, rootId: string, source: ChildSource): ChildTurn {
  const writer: ProviderRuntimeWriter = { userId: source.writer.userId, send(value: unknown) {
    const event = value as NormalizedMessage;
    if (event.kind === 'complete' || (event.kind === 'status' && event.text === 'Working')) return;
    source.writer.send({ ...event, historyVersion: source.context.historyVersion,
      ...(event.kind.startsWith('permission_') || event.kind === 'async_question' ? {} : { parentToolUseId: source.toolId }) });
  } };
  return { source, writer, projector: createCodexMainEvents(sessionId, childId, writer, { ...source.context }, { targetThreadId: rootId, sourceTurnId: source.sourceTurnId }) };
}

function trackCommand(connection: CodexAppServerConnection, entry: ChildBinding, childId: string, item: AnyRecord, timestamp?: number): void {
  if (item.type !== 'commandExecution' || !item.processId) return;
  const key = `process:${childId}:${item.processId}`;
  if (item.status === 'inProgress' && !entry.commands.has(key)) entry.commands.set(key, {
    summary: { taskId: key, toolUseId: item.id, taskType: 'command', description: item.command, startedAt: timestamp ?? Date.now() },
    release: connection.retain?.() ?? (() => {}),
  });
  if (item.status !== 'inProgress') { entry.commands.get(key)?.release(); entry.commands.delete(key); }
}

/** Root observers retain child output, approvals and background work with each native turn's original spawning history. */
export const codexChildObserver = {
  backgroundWork(connection: CodexAppServerConnection, rootThreadId: string): BackgroundTaskSummary[] {
    return [...children.get(connection)?.values() ?? []].filter((child) => child.rootThreadId === rootThreadId).flatMap((child) => [...child.commands.values()].map((entry) => entry.summary));
  },
  attach(connection: CodexAppServerConnection, sessionId: string, parentThreadId: string, childThreadId: string, toolId: string, sourceTurnId: string, writer: ProviderRuntimeWriter, context: ProviderRuntimeContext, currentVersion: () => number | undefined = () => context.historyVersion, tool?: CollabAgentTool): void {
    // Nested observers pass the original root down unchanged. A child can report
    // back to that root via "interacted"; observing it again would tag every
    // subsequent main-thread item as output of the spawning tool.
    if (childThreadId === parentThreadId) return;
    if (tool && !['spawnAgent', 'resumeAgent', 'followupTask', 'sendInput'].includes(tool)) return;
    let entries = children.get(connection);
    if (!entries) {
      entries = new Map(); children.set(connection, entries); const owned = entries; let reading = false;
      const monitor = setInterval(() => {
        if (reading) return; reading = true;
        void (async () => {
          for (const [id, child] of owned) {
            if (child.turnId || !child.commands.size) continue;
            const revision = child.revision;
            const page = await new CodexProtocolClient(connection).call('thread/backgroundTerminals/list', { threadId: id, limit: 100 });
            if (child.stopped || revision !== child.revision) continue;
            const running = new Set(page.data.map((terminal) => `process:${id}:${terminal.processId}`));
            for (const [key, command] of child.commands) if (!running.has(key)) { command.release(); child.commands.delete(key); }
          }
        })().catch((error) => console.error('[CodexChildObserver] Background state read failed', error instanceof Error ? error.message : String(error))).finally(() => { reading = false; });
      }, 10_000); monitor.unref();
      connection.onExit(() => { clearInterval(monitor); for (const child of owned.values()) child.stop(); owned.clear(); });
    }
    const source: ChildSource = { sourceTurnId, toolId, writer, context: { ...context }, currentVersion };
    const existing = entries.get(childThreadId);
    if (existing) {
      if (existing.source.sourceTurnId === sourceTurnId && existing.source.context.historyVersion === context.historyVersion) return;
      // A follow-up changes the next turn's origin; existing turns and background commands retain their identity.
      if (existing.turnId) existing.nextSource = source;
      else existing.source = source;
      return;
    }
    let release: (() => void) | undefined;
    const entry: ChildBinding = { rootThreadId: parentThreadId, source, turnId: null, turns: new Map(), commands: new Map(), revision: 0, stopped: false,
      stop() { entry.stopped = true; notifications(); permissions(); release?.(); release = undefined; for (const command of entry.commands.values()) command.release(); entry.commands.clear(); } };
    const projection = (turnId: string, origin = entry.source): ChildTurn => {
      let turn = entry.turns.get(turnId);
      if (!turn) { turn = turnProjection(sessionId, childThreadId, parentThreadId, origin); entry.turns.set(turnId, turn); }
      return turn;
    };
    const permissionWriter: ProviderRuntimeWriter = { userId: writer.userId, send(value) {
      const event = value as NormalizedMessage;
      const turn = event.turnId ? entry.turns.get(event.turnId) : undefined;
      (turn?.writer ?? entry.source.writer).send(event);
    } };
    const permissions = attachCodexPermissions(connection, sessionId, childThreadId, permissionWriter, {
      sourceVersion: (id) => entry.turns.get(id)?.source.context.historyVersion,
      currentVersion: () => entry.source.currentVersion() ?? 0,
    });
    const notifications = connection.onNotification((method, raw) => {
      const event = raw as AnyRecord; if (event.threadId !== childThreadId || entry.stopped) return;
      entry.revision++;
      const turnId = typeof event.turnId === 'string' ? event.turnId : event.turn?.id;
      if (method === 'turn/started' && typeof turnId === 'string') {
        entry.turnId = turnId; projection(turnId); if (!release) release = connection.retain?.();
      }
      const turn = typeof turnId === 'string' ? entry.turns.get(turnId) : undefined;
      if (!turn) { if (method.startsWith('item/')) entry.source.writer.send({ kind: 'history_refresh_required', sessionId }); return; }
      if ((method === 'item/started' || method === 'item/completed') && event.item) {
        trackCommand(connection, entry, childThreadId, event.item, event.item.startedAtMs);
        if (event.item.type === 'subAgentActivity' && ['started', 'interacted'].includes(event.item.kind)) {
          const nested = event.item.agentThreadId;
          codexChildObserver.attach(connection, sessionId, parentThreadId, nested, `${event.item.id}_${nested}`, turn.source.sourceTurnId, turn.writer, turn.source.context, turn.source.currentVersion);
        }
        if (event.item.type === 'collabAgentToolCall') for (const nested of event.item.receiverThreadIds ?? []) {
          codexChildObserver.attach(connection, sessionId, parentThreadId, nested, `${event.item.id}_${nested}`, turn.source.sourceTurnId, turn.writer, turn.source.context, turn.source.currentVersion, event.item.tool);
        }
      }
      if (method === 'error') turn.writer.send(createNormalizedMessage({
        kind: event.willRetry ? 'status' : 'error', provider: 'codex', sessionId, threadId: childThreadId, turnId,
        text: event.willRetry ? 'retrying' : undefined, content: event.error?.message,
      }));
      turn.projector.notification(method, event);
      if (method === 'turn/completed') {
        if (entry.turnId === turnId) { entry.turnId = null; release?.(); release = undefined; if (entry.nextSource) { entry.source = entry.nextSource; entry.nextSource = undefined; } }
        turn.projector.retire();
        turn.writer.send(createNormalizedMessage({
          kind: 'task_status', event: 'updated', id: `agent_status_${childThreadId}_${turnId}`, provider: 'codex',
          sessionId, threadId: childThreadId, turnId, taskId: `agent:${childThreadId}`, toolUseId: turn.source.toolId,
          status: event.turn.status === 'completed' ? 'completed' : event.turn.status === 'failed' ? 'failed' : 'stopped',
        }));
        while (entry.turns.size > 256) { const oldest = [...entry.turns.keys()].find((id) => id !== entry.turnId); if (!oldest) break; entry.turns.delete(oldest); }
      }
    });
    entries.set(childThreadId, entry);
    const rpc = new CodexProtocolClient(connection); const initialRevision = entry.revision;
    // Subscribe without overriding permissions or model; a newer live frame invalidates this asynchronous snapshot.
    void rpc.call('thread/resume', { threadId: childThreadId, excludeTurns: true }).then(async ({ thread }) => {
      if (entry.stopped) return;
      if (thread.historyMode === 'legacy') {
        const saved = (await rpc.call('thread/read', { threadId: childThreadId, includeTurns: true })).thread;
        if (entry.stopped || entry.revision !== initialRevision) return;
        for (const turn of saved.turns) { const target = projection(turn.id, source); for (const item of turn.items) { trackCommand(connection, entry, childThreadId, item); target.projector.notification('item/completed', { turnId: turn.id, item }); } }
        if (thread.status.type === 'active') entry.turnId = [...saved.turns].reverse().find((turn) => turn.status === 'inProgress')?.id ?? null;
      } else {
        const page = await rpc.call('thread/items/list', { threadId: childThreadId, limit: 100, sortDirection: 'desc' });
        if (entry.stopped || entry.revision !== initialRevision) return;
        for (const row of [...page.data].reverse()) { trackCommand(connection, entry, childThreadId, row.item, row.startedAtMs ?? undefined); projection(row.turnId, source).projector.notification('item/completed', { turnId: row.turnId, item: row.item }); }
        if (thread.status.type === 'active') {
          const active = await rpc.call('thread/turns/list', { threadId: childThreadId, limit: 1, sortDirection: 'desc', itemsView: 'notLoaded' });
          if (entry.stopped || entry.revision !== initialRevision) return;
          const turn = active.data.find((turn) => turn.status === 'inProgress');
          if (turn) { entry.turnId = turn.id; projection(turn.id, source); }
        }
      }
      if (entry.turnId && !release && !entry.stopped) release = connection.retain?.();
    }).catch((error) => {
      if (entry.stopped) return;
      writer.send({ kind: 'history_refresh_required', sessionId });
      console.error('[CodexChildObserver] Native child subscription failed', { childThreadId, error: error instanceof Error ? error.message : String(error) });
    });
  },
};
