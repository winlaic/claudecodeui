import { sessionsDb } from '@/modules/database/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { providerRuntimeService } from '@/modules/providers/services/provider-runtime.service.js';
import { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';
import { AppError } from '@/shared/index.js';

function resolve(sessionId: string) {
  const session = sessionsDb.getSessionById(sessionId);
  if (!session) throw new AppError('Session was not found.', { code: 'SESSION_NOT_FOUND', statusCode: 404 });
  const provider = providerRegistry.resolveProvider(session.provider);
  if (!provider.sessionActivities || !session.provider_session_id) throw new AppError('Native activities are unavailable.', { code: 'ACTIVITIES_UNAVAILABLE', statusCode: 409 });
  return { activities: provider.sessionActivities, reference: { nativeSessionId: session.provider_session_id, projectPath: session.project_path ?? '' } };
}

/** Activity routes read native work and serialize a single task stop against history mutations. */
export const sessionActivitiesService = {
  async read(sessionId: string) { const { activities, reference } = resolve(sessionId); await providerRuntimeService.observeSession(sessionId); return activities.read(reference); },
  async stop(sessionId: string, activityId: string): Promise<boolean> {
    const lease = await sessionExecutionService.acquireSessionWrite(sessionId);
    try { const { activities, reference } = resolve(sessionId); return await activities.stop(reference, activityId); }
    finally { lease.release(); }
  },
};
