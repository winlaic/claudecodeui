import { randomUUID } from 'node:crypto';

import { sessionsDb, sessionStateDb } from '@/modules/database/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import type { NativeSubagentHistoryAnchor } from '@/shared/index.js';
import { AppError } from '@/shared/index.js';

const cursors = new Map<string, { sessionId: string; version: number; anchor: string; nativeCursor: string; createdAt: number }>();

/** Task history routes bind child paging to its verified spawn and current application history revision. */
export const sessionSubagentHistoryService = {
  async read(sessionId: string, anchor: NativeSubagentHistoryAnchor, cursor?: string, expectedVersion?: number) {
    const session = sessionsDb.getSessionById(sessionId); const version = sessionStateDb.get(sessionId).historyVersion;
    if (!session?.provider_session_id) throw new AppError('Native conversation is unavailable.', { code: 'SESSION_NOT_READY', statusCode: 409 });
    const provider = providerRegistry.resolveProvider(session.provider);
    if (!provider.subagentHistory) throw new AppError('Native child history is unavailable.', { code: 'SUBAGENT_HISTORY_UNAVAILABLE', statusCode: 409 });
    const identity = JSON.stringify(anchor); const previous = cursor ? cursors.get(cursor) : undefined;
    if ((expectedVersion !== undefined && expectedVersion !== version) || (cursor && (!previous || previous.sessionId !== sessionId || previous.version !== version || previous.anchor !== identity))) throw new AppError('The child timeline belongs to earlier conversation history.', { code: 'HISTORY_VERSION_CHANGED', statusCode: 409 });
    const page = await provider.subagentHistory.readPage({ nativeSessionId: session.provider_session_id, projectPath: session.project_path ?? '' }, anchor, previous?.nativeCursor);
    if (sessionStateDb.get(sessionId).historyVersion !== version) throw new AppError('History changed during the child read.', { code: 'HISTORY_VERSION_CHANGED', statusCode: 409 });
    let next: string | null = null;
    if (page.cursor) {
      for (const [id, value] of cursors) if (Date.now() - value.createdAt > 15 * 60_000) cursors.delete(id);
      while (cursors.size >= 256) cursors.delete(cursors.keys().next().value!);
      next = randomUUID(); cursors.set(next, { sessionId, version, anchor: identity, nativeCursor: page.cursor, createdAt: Date.now() });
    }
    return { status: page.status, activity: page.activity, cursor: next, historyVersion: version };
  },
};
