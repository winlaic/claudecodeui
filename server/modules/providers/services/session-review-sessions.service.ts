import { randomUUID } from 'node:crypto';

import { sessionsDb, sessionStateDb, sessionNativeRunOperationsDb } from '@/modules/database/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';
import { sessionNativeRunsService } from '@/modules/providers/services/session-native-runs.service.js';
import { broadcastSessionUpserted } from '@/modules/websocket/index.js';
import type { SessionReviewTarget } from '@/shared/index.js';
import { AppError } from '@/shared/index.js';

/** Native review routes create an independent conversation with the source project's settings and no inherited history. */
export const sessionReviewSessionsService = {
  async start(sourceId: string, operationId: string, target: SessionReviewTarget, historyVersion: number, userId: number) {
    const existing = sessionNativeRunOperationsDb.get(operationId);
    if (existing) {
      if (existing.sourceSessionId !== sourceId || JSON.stringify(existing.operation.request) !== JSON.stringify({ kind: 'review', target })) throw new AppError('Review operation belongs to another request.', { code: 'OPERATION_ID_CONFLICT', statusCode: 409 });
      return existing.operation;
    }
    const lease = sessionExecutionService.acquire(sourceId, 'mutation');
    let childId: string | undefined;
    try {
      const source = sessionsDb.getSessionById(sourceId);
      if (!source?.provider_session_id || sessionStateDb.get(sourceId).historyVersion !== historyVersion) throw new AppError('The source history changed or is unavailable.', { code: 'HISTORY_VERSION_CHANGED', statusCode: 409 });
      const provider = providerRegistry.resolveProvider(source.provider);
      if (!provider.sessionRuns || !provider.sessionMetadata) throw new AppError('Native review is unavailable.', { code: 'NATIVE_RUN_UNAVAILABLE', statusCode: 409 });
      const native = await provider.sessionMetadata.read({ nativeSessionId: source.provider_session_id, projectPath: source.project_path ?? '' });
      childId = randomUUID();
      sessionsDb.createAppSession(childId, source.provider, source.project_path ?? '', `${source.custom_name || 'Session'} (review)`);
      const model = native.settings.model ?? source.model; const effort = native.settings.effort ?? source.effort;
      if (model) sessionsDb.setSessionModel(childId, model);
      if (effort) sessionsDb.setSessionEffort(childId, effort);
      if (source.permission_mode) sessionsDb.setSessionPermissionMode(childId, source.permission_mode);
      const operation = await sessionNativeRunsService.start(childId, operationId, { kind: 'review', target }, 0, userId, sourceId, { ...native.settings, modelProvider: native.modelProvider });
      await broadcastSessionUpserted(childId);
      return operation;
    } catch (error) {
      if (childId && !sessionNativeRunOperationsDb.get(operationId)) sessionsDb.deleteSessionById(childId);
      throw error;
    } finally { lease.release(); }
  },
};
