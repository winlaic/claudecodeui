import { sessionsDb, sessionStateDb, userPreferencesDb } from '@/modules/database/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { sessionMetadataOperationsService } from '@/modules/providers/services/session-metadata-operations.service.js';
import { broadcastSessionUpserted } from '@/modules/websocket/index.js';

const jobs = new Map<string, { controller: AbortController; done: Promise<void> }>();

/** Chat dispatch starts isolated naming; explicit rename and shutdown cancel it without touching main turns. */
export const sessionTitleService = {
  async cancel(sessionId: string): Promise<void> {
    const job = jobs.get(sessionId);
    if (!job) return;
    job.controller.abort();
    await job.done;
  },
  start(sessionId: string, initialMessage: string, userId: string | number | null): void {
    const session = sessionsDb.getSessionById(sessionId);
    if (!session?.provider_session_id || jobs.has(sessionId) || sessionStateDb.get(sessionId).titleSource !== 'fallback') return;
    const user = Number(userId);
    const enabled = Number.isSafeInteger(user) && user > 0 ? userPreferencesDb.getPreferences(user).codexAutoTitles : undefined;
    if (enabled === false || enabled === null) return;
    const provider = providerRegistry.resolveProvider(session.provider);
    if (!provider.sessionTitles || !provider.sessionMetadata) return;
    const controller = new AbortController();
    const reference = { nativeSessionId: session.provider_session_id, projectPath: session.project_path ?? '' };
    const done = (async () => {
      try {
        const native = await provider.sessionMetadata!.read(reference);
        if (controller.signal.aborted) return;
        if (native.title) {
          if (sessionStateDb.get(sessionId).titleSource === 'fallback') {
            sessionsDb.updateSessionCustomName(sessionId, native.title);
            sessionStateDb.update(sessionId, { ...sessionStateDb.get(sessionId), titleSource: 'native', nativeTitle: native.title });
            await broadcastSessionUpserted(sessionId);
          }
          return;
        }
        const historyVersion = sessionStateDb.get(sessionId).historyVersion;
        let titleInput = sessionStateDb.get(sessionId).titleInput ?? initialMessage;
        if (provider.historyOperations && native.historyMode === 'paginated') {
          const history = await provider.historyOperations.inspect(reference);
          if (!history.turnIds.length) return;
          titleInput = (await provider.historyOperations.inspect(reference, history.turnIds[0])).restoredInput?.content ?? titleInput;
        }
        const title = await provider.sessionTitles!.generate({ model: native.settings.model ?? session.model ?? '', modelProvider: native.modelProvider,
          projectPath: reference.projectPath, initialMessage: titleInput }, controller.signal);
        if (controller.signal.aborted || sessionStateDb.get(sessionId).titleSource !== 'fallback' || sessionStateDb.get(sessionId).historyVersion !== historyVersion) return;
        const current = await provider.sessionMetadata!.read(reference);
        if (current.title !== native.title || controller.signal.aborted) return;
        await sessionMetadataOperationsService.requireApplied({ sessionId, kind: 'rename', title, origin: 'native', historyVersion });
      } catch (error) {
        if (!controller.signal.aborted) console.warn('[SessionTitle] Isolated naming did not finish cleanly', { sessionId, error: error instanceof Error ? error.message : String(error) });
      } finally { if (jobs.get(sessionId)?.controller === controller) jobs.delete(sessionId); }
    })();
    jobs.set(sessionId, { controller, done });
  },
  async close(): Promise<void> {
    for (const job of jobs.values()) job.controller.abort();
    await Promise.all([...jobs.values()].map((job) => job.done));
  },
};
