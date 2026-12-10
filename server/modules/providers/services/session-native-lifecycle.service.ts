import { getConnection, sessionsDb, sessionStateDb, asyncQuestionsDb } from '@/modules/database/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';
import { sessionMetadataOperationsService } from '@/modules/providers/services/session-metadata-operations.service.js';
import { sessionHistoryCache } from '@/modules/providers/services/session-history-cache.service.js';
import { asyncQuestionsService } from '@/modules/providers/services/async-questions.service.js';
import { broadcastToConnectedClients, broadcastSessionUpserted } from '@/modules/websocket/index.js';
import { AppError } from '@/shared/index.js';

function resolve(sessionId: string) {
  const session = sessionsDb.getSessionById(sessionId);
  if (!session) throw new AppError('Session was not found.', { code: 'SESSION_NOT_FOUND', statusCode: 404 });
  return { session, provider: providerRegistry.resolveProvider(session.provider) };
}

/** Sessions facade uses this coordinator for native thread collections and context boundaries. */
export const sessionNativeLifecycleService = {
  async clearContext(sessionId: string): Promise<{ sessionId: string; cleared: boolean } | null> {
    const { provider } = resolve(sessionId);
    if (!provider.sessionMetadata) return null;
    const lease = sessionExecutionService.acquire(sessionId, 'mutation');
    try {
      const { session } = resolve(sessionId);
      if (!session.provider_session_id) return { sessionId, cleared: false };
      const reference = { nativeSessionId: session.provider_session_id, projectPath: session.project_path ?? '' };
      const native = await provider.sessionMetadata.read(reference);
      const activities = await provider.sessionActivities?.read(reference) ?? [];
      const queued = await provider.sessionQueue?.list(reference) ?? [];
      if (native.active || activities.some((activity) => activity.status === 'running') || queued.length) throw new AppError('Stop active work and remove pending native inputs before clearing context.', { code: 'SESSION_BUSY', statusCode: 409 });
      const state = sessionStateDb.get(sessionId);
      getConnection().transaction(() => {
        if (native.path) sessionsDb.repointSessionToProviderSession(sessionId, { providerSessionId: reference.nativeSessionId, jsonlPath: native.path });
        sessionsDb.clearProviderSessionContext(sessionId);
        sessionStateDb.update(sessionId, { ...state, historyVersion: state.historyVersion + 1 });
        for (const question of asyncQuestionsDb.list(sessionId)) if (question.threadId === reference.nativeSessionId && question.status !== 'answered') asyncQuestionsDb.update({ ...question, status: 'revoked' });
      })();
      sessionHistoryCache.invalidate(sessionId);
      for (const question of asyncQuestionsDb.list(sessionId)) asyncQuestionsService.publish(question);
      broadcastToConnectedClients(JSON.stringify({ kind: 'history_refresh_required', sessionId, historyVersion: state.historyVersion + 1 }));
      await broadcastSessionUpserted(sessionId);
      return { sessionId, cleared: true };
    } finally { lease.release(); }
  },

  async deleteCollection(sessionId: string, deleteFromDisk: boolean): Promise<boolean | null> {
    const { provider } = resolve(sessionId);
    if (!provider.sessionMetadata) return null;
    const lease = sessionExecutionService.acquire(sessionId, 'mutation');
    try {
      const { session } = resolve(sessionId);
      const targets = [...(session.provider_session_id ? [{ providerSessionId: session.provider_session_id, jsonlPath: session.jsonl_path }] : []), ...sessionsDb.getSupersededProviderSessions(sessionId)];
      const unique = [...new Map(targets.map((target) => [target.providerSessionId, target])).values()];
      // Preflight the entire collection before deleting its first member. Native storage enforces external dependencies.
      for (const target of unique) {
        const reference = { nativeSessionId: target.providerSessionId, projectPath: session.project_path ?? '' };
        if (!await provider.sessionMetadata.exists(reference)) continue;
        const native = await provider.sessionMetadata.read(reference);
        const activity = await provider.sessionActivities?.read(reference) ?? [];
        if (native.active || activity.some((entry) => entry.status === 'running')) throw new AppError('Stop all native work before deleting the conversation.', { code: 'SESSION_BUSY', statusCode: 409 });
      }
      if (deleteFromDisk) for (const target of unique) {
        const reference = { nativeSessionId: target.providerSessionId, projectPath: session.project_path ?? '' };
        if (await provider.sessionMetadata.exists(reference)) await sessionMetadataOperationsService.requireApplied({ sessionId, nativeSessionId: target.providerSessionId, kind: 'delete' }, lease);
      }
      getConnection().transaction(() => {
        // Persistent ownership records also prevent app-only deletion from rediscovering old context as new sessions.
        for (const target of unique) sessionsDb.markProviderSessionSuperseded({ ...target, provider: session.provider, sessionId, reason: 'deleted' });
        sessionsDb.deleteSessionById(sessionId);
      })();
      sessionHistoryCache.invalidate(sessionId);
      return deleteFromDisk && unique.length > 0;
    } finally { lease.release(); }
  },
};
