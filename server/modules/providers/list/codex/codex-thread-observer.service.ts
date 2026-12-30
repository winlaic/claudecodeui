import { codexChildObserver } from '@/modules/providers/list/codex/codex-child-observer.service.js';
import { createCodexMainEvents } from '@/modules/providers/list/codex/codex-main-events.js';
import { attachCodexPermissions } from '@/modules/providers/list/codex/codex-main-permissions.js';
import { codexSessionActivities } from '@/modules/providers/list/codex/codex-session-activities.provider.js';
import type { AnyRecord, BackgroundTaskSummary, CodexAppServerConnection, ProviderRuntimeContext, ProviderRuntimeWriter } from '@/shared/index.js';
import { createCompleteMessage, createNormalizedMessage } from '@/shared/index.js';

type ThreadBinding = {
  sessionId: string; threadId: string; writer: ProviderRuntimeWriter; context: ProviderRuntimeContext;
  turns: Map<string, { events: ReturnType<typeof createCodexMainEvents>; historyVersion?: number; completed?: AnyRecord; errorReported?: boolean }>;
  activity: Map<string, () => void>;
  disposePermissions: () => void;
  currentTurnId: string | null;
  submissions: Map<string, Promise<boolean>>;
  inputTurns: Map<string, string>;
  tasks: Map<string, BackgroundTaskSummary>;
  activityRevision: number;
};
const bindings = new WeakMap<CodexAppServerConnection, Map<string, ThreadBinding>>();
const sessions = new Map<string, { connection: CodexAppServerConnection; binding: ThreadBinding }>();

function retain(binding: ThreadBinding, connection: CodexAppServerConnection, id: string): void {
  if (!binding.activity.has(id)) binding.activity.set(id, connection.retain?.() ?? (() => {}));
}
function release(binding: ThreadBinding, id: string): void {
  binding.activity.get(id)?.(); binding.activity.delete(id);
}

/** Runtime and queue observation keep one connection-level subscriber, with source-turn epochs preserved after foreground completion. */
export const codexThreadObserver = {
  reference(sessionId: string) {
    const current = sessions.get(sessionId);
    return current ? { nativeSessionId: current.binding.threadId, projectPath: '' } : null;
  },
  active(sessionId: string) {
    const current = sessions.get(sessionId);
    return current?.binding.currentTurnId ? { connection: current.connection, threadId: current.binding.threadId,
      turnId: current.binding.currentTurnId, submissions: current.binding.submissions } : null;
  },
  backgroundWork(): Array<{ sessionId: string; tasks: BackgroundTaskSummary[] }> {
    return [...sessions.entries()].map(([sessionId, entry]) => ({ sessionId, tasks: [...entry.binding.tasks.values(), ...codexChildObserver.backgroundWork(entry.connection, entry.binding.threadId)] })).filter((entry) => entry.tasks.length > 0);
  },
  inputTurn(connection: CodexAppServerConnection, threadId: string, clientId: string): string | null {
    const binding = bindings.get(connection)?.get(threadId); if (!binding) return null;
    const turnId = binding.inputTurns.get(clientId);
    return turnId && binding?.turns.get(turnId)?.historyVersion === binding.context.historyVersion ? turnId : null;
  },
  errorReported(connection: CodexAppServerConnection, threadId: string, turnId: string): boolean { return Boolean(bindings.get(connection)?.get(threadId)?.turns.get(turnId)?.errorReported); },
  completed(connection: CodexAppServerConnection, threadId: string, turnId: string): AnyRecord | undefined { return bindings.get(connection)?.get(threadId)?.turns.get(turnId)?.completed; },
  bind(connection: CodexAppServerConnection, sessionId: string, threadId: string, writer: ProviderRuntimeWriter, context: ProviderRuntimeContext): void {
    let threads = bindings.get(connection);
    if (!threads) {
      threads = new Map(); bindings.set(connection, threads);
      const observed = threads;
      let reading = false;
      const monitor = setInterval(() => {
        if (reading) return;
        reading = true;
        void (async () => {
          for (const binding of observed.values()) {
            if (binding.currentTurnId || !binding.activity.size) continue;
            const revision = binding.activityRevision;
            const activities = await codexSessionActivities.read({ nativeSessionId: binding.threadId, projectPath: '' });
            if (revision !== binding.activityRevision) continue;
            const running = new Set(activities.filter((activity) => activity.status === 'running').map((activity) => activity.id));
            for (const id of binding.activity.keys()) if (!id.startsWith('turn:') && !running.has(id)) { release(binding, id); binding.tasks.delete(id); }
          }
        })().catch((error) => console.error('[CodexObserver] Background state read failed', error instanceof Error ? error.message : String(error))).finally(() => { reading = false; });
      }, 10_000);
      monitor.unref();
      connection.onExit(() => {
        clearInterval(monitor);
        for (const binding of observed.values()) {
          if (binding.currentTurnId) binding.writer.send({ ...createCompleteMessage({ provider: 'codex', sessionId: binding.sessionId, exitCode: 1 }), turnId: binding.currentTurnId, historyVersion: binding.turns.get(binding.currentTurnId)?.historyVersion });
          binding.disposePermissions(); for (const dispose of binding.activity.values()) dispose(); binding.activity.clear();
          if (sessions.get(binding.sessionId)?.binding === binding) sessions.delete(binding.sessionId);
        }
        observed.clear();
      });
      connection.onNotification((method, value) => {
        const params = value as AnyRecord;
        const binding = observed.get(params?.threadId);
        if (!binding) return;
        try {
          if (method === 'thread/queue/changed') { binding.writer.send({ kind: 'session_queue', sessionId: binding.sessionId }); return; }
          if (['thread/settings/updated', 'thread/name/updated', 'thread/archived', 'thread/unarchived', 'thread/deleted'].includes(method)) { binding.writer.send({ kind: 'session_metadata', sessionId: binding.sessionId }); return; }
          const turnId = typeof params.turnId === 'string' ? params.turnId : params.turn?.id;
          if (method === 'turn/started' && typeof turnId === 'string') {
            binding.activityRevision++;
            // A turn's projector captures its epoch once; late frames never receive the newest epoch.
            if (!binding.turns.has(turnId)) binding.turns.set(turnId, { events: createCodexMainEvents(binding.sessionId, binding.threadId, binding.writer, { ...binding.context }), historyVersion: binding.context.historyVersion });
            retain(binding, connection, `turn:${turnId}`);
            binding.currentTurnId = turnId;
            binding.writer.send(createNormalizedMessage({ kind: 'status', provider: 'codex', sessionId: binding.sessionId, text: 'Working', threadId: binding.threadId, turnId, historyVersion: binding.turns.get(turnId)?.historyVersion }));
          }
          const events = typeof turnId === 'string' ? binding.turns.get(turnId) : undefined;
          if ((method === 'item/started' || method === 'item/completed') && params.item) {
            const item = params.item;
            binding.activityRevision++;
            if (item.type === 'userMessage' && typeof item.clientId === 'string') {
              binding.submissions.set(item.clientId, Promise.resolve(true));
              if (typeof turnId === 'string') binding.inputTurns.set(item.clientId, turnId);
              while (binding.inputTurns.size > 512) binding.inputTurns.delete(binding.inputTurns.keys().next().value!);
              while (binding.submissions.size > 512) binding.submissions.delete(binding.submissions.keys().next().value!);
            }
            if (item.type === 'commandExecution' && item.processId) {
              const id = `process:${item.processId}`;
              if (item.status === 'inProgress') {
                retain(binding, connection, id);
                binding.tasks.set(id, { taskId: id, toolUseId: item.id, taskType: 'command', description: item.command, startedAt: item.startedAtMs ?? Date.now() });
              } else { release(binding, id); binding.tasks.delete(id); }
            }
            if (item.type === 'subAgentActivity') {
              const key = `agent:${item.agentThreadId}`;
              if (item.kind === 'started' || item.kind === 'interacted') {
                const toolId = `${item.id}_${item.agentThreadId}`;
                codexChildObserver.attach(connection, binding.sessionId, binding.threadId, item.agentThreadId, toolId, turnId, binding.writer,
                  { ...binding.context, historyVersion: events?.historyVersion }, () => binding.context.historyVersion);
                if (item.kind === 'started') {
                  retain(binding, connection, key);
                  binding.tasks.set(key, { taskId: key, toolUseId: toolId, taskType: 'agent', description: item.agentPath, startedAt: item.startedAtMs ?? Date.now() });
                }
              } else {
                release(binding, key);
                binding.tasks.delete(key);
              }
            }
            if (item.type === 'collabAgentToolCall') for (const childId of item.receiverThreadIds ?? []) {
              codexChildObserver.attach(connection, binding.sessionId, binding.threadId, childId, `${item.id}_${childId}`, turnId, binding.writer, { ...binding.context, historyVersion: events?.historyVersion }, () => binding.context.historyVersion, item.tool);
            }
            if (item.type === 'collabAgentToolCall') for (const [id, state] of Object.entries(item.agentsStates ?? {}) as Array<[string, { status: string }]>) {
              const key = `agent:${id}`;
              if (['running', 'pendingInit'].includes(state.status)) {
                retain(binding, connection, key);
                binding.tasks.set(key, { taskId: key, toolUseId: `${item.id}_${id}`, taskType: 'agent', description: item.prompt || item.tool, startedAt: item.startedAtMs ?? Date.now() });
              } else { release(binding, key); binding.tasks.delete(key); }
            }
          }
          if (method === 'error' && events) {
            if (!params.willRetry) events.errorReported = true;
            binding.writer.send(createNormalizedMessage({ kind: params.willRetry ? 'status' : 'error', provider: 'codex',
              sessionId: binding.sessionId, text: params.willRetry ? 'retrying' : undefined, content: params.error?.message || 'Codex error',
              turnId, historyVersion: events.historyVersion }));
          }
          if (events) events.events.notification(method, params);
          else if (method.startsWith('item/')) binding.writer.send({ kind: 'history_refresh_required', sessionId: binding.sessionId });
          if (method === 'turn/completed' && typeof turnId === 'string') {
            release(binding, `turn:${turnId}`);
            if (binding.currentTurnId === turnId) binding.currentTurnId = null;
            if (events) events.completed = { id: params.turn.id, status: params.turn.status, error: params.turn.error };
            events?.events.retire();
            // Bound completed source metadata; unresolved background output uses a history refresh when evicted.
            while (binding.turns.size > 256) {
              const oldest = [...binding.turns].find(([, source]) => source.completed);
              if (!oldest) break;
              binding.turns.delete(oldest[0]);
            }
            // Completion is emitted for autonomous native queue turns too, not only runtime.run calls.
            binding.writer.send({ ...createCompleteMessage({ provider: 'codex', sessionId: binding.sessionId, exitCode: params.turn.status === 'failed' ? 1 : 0, aborted: params.turn.status === 'interrupted' }), turnId,
              historyVersion: events?.historyVersion });
          }
        } catch (error) { console.error('[CodexObserver] Native notification failed', { method, error: error instanceof Error ? error.message : String(error) }); }
      });
    }
    const previous = threads.get(threadId);
    if (previous) { previous.writer = writer; previous.context = context; sessions.set(sessionId, { connection, binding: previous }); return; }
    const binding: ThreadBinding = { sessionId, threadId, writer, context, turns: new Map(), activity: new Map(), currentTurnId: null, submissions: new Map(), inputTurns: new Map(), tasks: new Map(), activityRevision: 0,
      disposePermissions: attachCodexPermissions(connection, sessionId, threadId, writer, { sourceVersion: (id) => binding.turns.get(id)?.historyVersion ?? (context.historyVersion === undefined ? 0 : undefined), currentVersion: () => binding.context.historyVersion ?? 0 }) };
    threads.set(threadId, binding); sessions.set(sessionId, { connection, binding });
  },
};
