import { getConnection, sessionsDb, sessionStateDb } from '@/modules/database/index.js';
import { sessionHistoryCache } from '@/modules/providers/services/session-history-cache.service.js';
import type { ProviderSessionMetadata } from '@/shared/index.js';

/** Native read and mutation coordination commit a re-creatable application mirror while preserving unknown legacy overrides. */
export const sessionMetadataMirrorService = {
  commit(sessionId: string, native: ProviderSessionMetadata): void {
    const state = sessionStateDb.get(sessionId);
    const previous = sessionsDb.getSessionById(sessionId);
    const changedPath = Boolean(native.path && previous?.jsonl_path && native.path !== previous.jsonl_path);
    if (changedPath) state.historyVersion++;
    getConnection().transaction(() => {
      sessionStateDb.update(sessionId, { ...state, nativeTitle: native.title });
      // Manual provenance prevents auto naming; it does not freeze a mirror against subsequent native manual renames.
      if (native.title && state.titleSource !== 'legacy') sessionsDb.updateSessionCustomName(sessionId, native.title);
      if (state.nativeArchiveSynced) sessionsDb.updateSessionIsArchived(sessionId, native.archived);
      if (native.path && native.path !== previous?.jsonl_path) sessionsDb.repointSessionToProviderSession(sessionId, { providerSessionId: native.nativeSessionId, jsonlPath: native.path });
      if (native.settings.model !== undefined && native.settings.model !== null) sessionsDb.setSessionModel(sessionId, native.settings.model);
      if (native.settings.effort !== undefined) sessionsDb.setSessionEffort(sessionId, native.settings.effort ?? 'default');
    })();
    if (changedPath) sessionHistoryCache.invalidate(sessionId);
  },
};
