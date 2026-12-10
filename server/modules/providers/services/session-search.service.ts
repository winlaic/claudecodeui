import { randomUUID } from 'node:crypto';

import { sessionsDb, sessionStateDb } from '@/modules/database/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { AppError } from '@/shared/index.js';

const cursors = new Map<string, { sessionId: string; historyVersion: number; query: string; scope: 'messages' | 'all'; nativeCursor: string; createdAt: number }>();
function resolve(sessionId: string, version?: number) {
  const session = sessionsDb.getSessionById(sessionId); const historyVersion = sessionStateDb.get(sessionId).historyVersion;
  if (!session?.provider_session_id) throw new AppError('Native session is unavailable.', { code: 'SESSION_NOT_READY', statusCode: 409 });
  if (version !== undefined && version !== historyVersion) throw new AppError('The search belongs to an earlier history version.', { code: 'HISTORY_VERSION_CHANGED', statusCode: 409 });
  const search = providerRegistry.resolveProvider(session.provider).sessionSearch;
  if (!search) throw new AppError('Native search is unavailable.', { code: 'NATIVE_SEARCH_UNAVAILABLE', statusCode: 409 });
  return { search, historyVersion, reference: { nativeSessionId: session.provider_session_id, projectPath: session.project_path ?? '' } };
}

/** Search routes bind native cursors to application history and hydrate exact native turns on demand. */
export const sessionSearchService = {
  async search(sessionId: string, query: string, scope: 'messages' | 'all', cursor?: string, signal?: AbortSignal) {
    const { search, reference, historyVersion } = resolve(sessionId);
    const previous = cursor ? cursors.get(cursor) : undefined;
    if (cursor && (!previous || previous.sessionId !== sessionId || previous.historyVersion !== historyVersion || previous.query !== query || previous.scope !== scope)) throw new AppError('The search cursor expired or belongs to different history.', { code: 'SEARCH_CURSOR_STALE', statusCode: 409 });
    const page = await search.search(reference, query, scope, previous?.nativeCursor, signal);
    resolve(sessionId, historyVersion);
    let nextCursor: string | null = null;
    if (page.cursor) {
      for (const [key, value] of cursors) if (Date.now() - value.createdAt > 15 * 60_000) cursors.delete(key);
      while (cursors.size >= 256) cursors.delete(cursors.keys().next().value!);
      nextCursor = randomUUID(); cursors.set(nextCursor, { sessionId, historyVersion, query, scope, nativeCursor: page.cursor, createdAt: Date.now() });
    }
    return { historyVersion, matches: page.matches.map(({ text, ...match }) => {
      const at = text.toLowerCase().indexOf(query.toLowerCase()); const start = Math.max(0, at - 80);
      return { ...match, snippet: `${start > 0 ? '…' : ''}${text.slice(start, start + 300)}` };
    }), cursor: nextCursor };
  },
  async readTurn(sessionId: string, turnId: string, historyVersion: number) {
    const { search, reference } = resolve(sessionId, historyVersion);
    const messages = await search.readTurn(reference, turnId); resolve(sessionId, historyVersion);
    return { messages: messages.map((message) => ({ ...message, sessionId, historyVersion })), historyVersion };
  },
};
