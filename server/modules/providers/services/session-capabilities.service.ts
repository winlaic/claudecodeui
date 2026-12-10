import { sessionsDb, sessionStateDb } from '@/modules/database/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { sessionMetadataService } from '@/modules/providers/services/session-metadata.service.js';
import { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';
import { AppError } from '@/shared/index.js';

/** Session tool routes expose current per-session availability rather than frontend provider-name checks. */
export const sessionCapabilitiesService = {
  async read(sessionId: string) {
    const session = sessionsDb.getSessionById(sessionId);
    if (!session) throw new AppError('Session was not found.', { code: 'SESSION_NOT_FOUND', statusCode: 404 });
    const provider = providerRegistry.resolveProvider(session.provider);
    const native = await sessionMetadataService.read(sessionId);
    const activities = native ? await provider.sessionActivities?.read({ nativeSessionId: native.nativeSessionId, projectPath: session.project_path ?? '' }) ?? [] : [];
    const busy = sessionExecutionService.isBusy(sessionId) || Boolean(native?.active) || activities.some((activity) => activity.status === 'running');
    const ready = Boolean(native);
    return { historyVersion: sessionStateDb.get(sessionId).historyVersion, native, titleSource: sessionStateDb.get(sessionId).titleSource, nativeArchiveSynced: Boolean(sessionStateDb.get(sessionId).nativeArchiveSynced),
      capabilities: {
        history: { supported: Boolean(provider.historyOperations), available: ready && !busy && native?.historyMode === 'paginated',
          reason: !ready ? 'SESSION_NOT_READY' : busy ? 'SESSION_BUSY' : native?.historyMode === 'legacy' ? 'REQUIRES_NATIVE_MIGRATION' : undefined },
        metadata: { supported: Boolean(provider.sessionMetadata), available: ready },
        titles: { supported: Boolean(provider.sessionTitles), available: ready },
        queue: { supported: Boolean(provider.sessionQueue), available: ready && native?.historyMode !== 'legacy' && sessionExecutionService.sessionWriteAvailable(sessionId), reason: native?.historyMode === 'legacy' ? 'REQUIRES_NATIVE_MIGRATION' : undefined },
        search: { supported: Boolean(provider.sessionSearch), available: ready && native?.historyMode === 'paginated' },
        migration: { supported: Boolean(provider.historyMigration), available: ready && !busy && native?.historyMode === 'legacy' },
        nativeRuns: { supported: Boolean(provider.sessionRuns), available: ready && !busy && native?.historyMode === 'paginated' },
        activities: { supported: Boolean(provider.sessionActivities), available: ready },
      },
    };
  },
};
