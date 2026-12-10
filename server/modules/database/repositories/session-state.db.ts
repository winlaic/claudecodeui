import { getConnection } from '@/modules/database/connection.js';
import type { ProviderSessionState } from '@/shared/types.js';

/** Providers use this repository for application revisions and explicitly recorded title provenance. */
export const sessionStateDb = {
  get(sessionId: string): ProviderSessionState {
    const row = getConnection().prepare('SELECT history_version, native_title, title_source FROM provider_session_state WHERE session_id = ?').get(sessionId) as {
      history_version: number; native_title: string | null; title_source: ProviderSessionState['titleSource'];
    } | undefined;
    return row ? { historyVersion: row.history_version, nativeTitle: row.native_title, titleSource: row.title_source }
      : { historyVersion: 0, nativeTitle: null, titleSource: 'legacy' };
  },
  update(sessionId: string, state: ProviderSessionState): void {
    getConnection().prepare(`INSERT INTO provider_session_state (session_id, history_version, native_title, title_source) VALUES (?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET history_version = excluded.history_version, native_title = excluded.native_title, title_source = excluded.title_source`)
      .run(sessionId, state.historyVersion, state.nativeTitle, state.titleSource);
  },
};
