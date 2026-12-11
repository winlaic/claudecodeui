import { sessionsDb, sessionStateDb } from '@/modules/database/index.js';
import { asyncQuestionsService } from '@/modules/providers/services/async-questions.service.js';
import type { FetchHistoryOptions, FetchHistoryResult, IProviderSessions, NormalizedMessage } from '@/shared/index.js';
import { AppError, readObjectRecord } from '@/shared/index.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import { CodexLegacySessionsReader } from '@/modules/providers/list/codex/codex-legacy-sessions.reader.js';
import { CodexMessageProjector } from '@/modules/providers/list/codex/codex-message.projector.js';
import { CodexHistoryReader, readCodexHistoryMode } from '@/modules/providers/list/codex/codex-history.reader.js';
import { CodexHistoryOperations } from '@/modules/providers/list/codex/codex-history-operations.provider.js';
import { readCodexLiveTurnIds } from '@/modules/providers/list/codex/codex-legacy-turns.reader.js';
import { sessionHistoryCache } from '@/modules/providers/services/session-history-cache.service.js';
import { sliceTailPage } from '@/shared/index.js';

/** Provider registry uses this facade for history, projection and edit boundaries. */
export class CodexSessionsProvider implements IProviderSessions {
  readonly historyPaging = 'cursor' as const;
  private readonly nativeHistory = new CodexHistoryReader();
  private readonly legacyHistory = new CodexLegacySessionsReader();

  /** Read-only anchor validation for history consumers; native edits use the operation coordinator. */
  async resolveEditAnchor(sessionId: string, anchorId: string): Promise<{ found: boolean; resumeThroughId: string | null }> {
    const session = sessionsDb.getSessionById(sessionId);
    if (!session?.provider_session_id || !session.jsonl_path) return { found: false, resumeThroughId: null };
    const turns = await readCodexHistoryMode(session.jsonl_path) === 'paginated'
      ? (await new CodexHistoryOperations().inspect({ nativeSessionId: session.provider_session_id, projectPath: session.project_path ?? '' })).turnIds
      : await readCodexLiveTurnIds(session.jsonl_path);
    const index = turns.indexOf(anchorId);
    return { found: index >= 0, resumeThroughId: index > 0 ? turns[index - 1] : null };
  }

  private readonly projector = new CodexMessageProjector();
  normalizeMessage(raw: unknown, sessionId: string | null): NormalizedMessage[] {
    const record = readObjectRecord(raw);
    if (sessionId && typeof record?.message?.content === 'string') asyncQuestionsService.observeReply(sessionId, record.message.content);
    return this.projector.normalizeMessage(raw, sessionId);
  }


  /**
   * Loads Codex JSONL history and keeps token usage metadata when the
   * transcript reported it.
   */
  async fetchHistory(
    sessionId: string,
    options: FetchHistoryOptions = {},
  ): Promise<FetchHistoryResult> {
    const session = sessionsDb.getSessionById(sessionId);
    const threadId = options.providerSessionId ?? session?.provider_session_id;
    const transcriptPath = options.transcriptPath ?? session?.jsonl_path ?? null;
    const mode = !transcriptPath && threadId ? await codexAppServer.withConnection(async (connection) => (await new CodexProtocolClient(connection).call('thread/read', { threadId })).thread.historyMode) : await readCodexHistoryMode(transcriptPath);
    if (threadId && mode === 'paginated') {
      const version = sessionStateDb.get(sessionId).historyVersion;
      const result = await this.nativeHistory.read(sessionId, threadId, version, options);
      if (sessionStateDb.get(sessionId).historyVersion !== version) throw new AppError('History changed while loading the page.', { code: 'HISTORY_CURSOR_STALE', statusCode: 409 });
      return result;
    }

    // Cursor support describes modern histories; legacy rollouts still use the original file-validated full-history cache.
    const full = await sessionHistoryCache.getFullHistory({ sessionId, transcriptPath,
      loadFull: () => this.legacyHistory.fetchHistory(sessionId, { ...options, limit: null, offset: 0 }) });
    if (!full) return this.legacyHistory.fetchHistory(sessionId, options);
    const limit = options.limit ?? null; const offset = options.offset ?? 0;
    const { page, hasMore } = sliceTailPage(full.messages, limit, offset);
    return { ...full, messages: page, hasMore, limit, offset };
  }
}

export { extractCodexUserImages } from '@/modules/providers/list/codex/codex-user-images.decoder.js';
export { parseCodexExecScript } from '@/modules/providers/list/codex/codex-exec-script.parser.js';
export { cleanCodexShellOutput } from '@/modules/providers/list/codex/codex-shell-output.parser.js';
export { parseCodexPatch } from '@/modules/providers/list/codex/codex-patch.parser.js';
