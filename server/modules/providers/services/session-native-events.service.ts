import { sessionsDb, sessionStateDb } from '@/modules/database/index.js';
import { sessionQueueService } from '@/modules/providers/services/session-queue.service.js';
import { chatRunRegistry, broadcastToConnectedClients } from '@/modules/websocket/index.js';
import type { LLMProvider, NormalizedMessage, ProviderRuntimeWriter } from '@/shared/index.js';

const currentTurns = new Map<string, string>();

/** Runtime contexts give persistent native observers a session gateway that creates a run for autonomous turns. */
export function createNativeSessionWriter(sessionId: string, userId: string | number | null): ProviderRuntimeWriter {
  return {
    // Persistent observers forward into the current run; notifications must use
    // that run's owner even when observation was attached without a request.
    get userId() { return userId ?? chatRunRegistry.getRun(sessionId)?.writer.userId ?? null; },
    send(value: unknown) {
      const event = value as NormalizedMessage;
      if (!event || typeof event !== 'object') return;
      if (['session_queue', 'session_metadata', 'history_refresh_required'].includes(event.kind)) {
        broadcastToConnectedClients(JSON.stringify(event)); return;
      }
      const session = sessionsDb.getSessionById(sessionId);
      if (!session || (event.historyVersion !== undefined && event.historyVersion !== sessionStateDb.get(sessionId).historyVersion)) return;
      if (event.kind === 'text' && event.role === 'user' && typeof event.id === 'string') sessionQueueService.observeInput(sessionId, event.id);
      let run = chatRunRegistry.getRun(sessionId) ?? null;
      if (event.kind === 'status' && event.text === 'Working' && typeof event.turnId === 'string') {
        currentTurns.set(sessionId, event.turnId);
        if (!run || run.status !== 'running') run = chatRunRegistry.startRun({ appSessionId: sessionId, provider: session.provider as LLMProvider,
          providerSessionId: session.provider_session_id, userId: userId ?? run?.writer.userId ?? null, connection: null });
        if (run) run.historyVersion = event.historyVersion;
      }
      if (event.kind === 'complete' && event.turnId !== currentTurns.get(sessionId)) return;
      run?.writer.send(event);
    },
  };
}
