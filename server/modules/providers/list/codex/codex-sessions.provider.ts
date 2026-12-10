import path from 'node:path';

import { sessionsDb, sessionStateDb } from '@/modules/database/index.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { asyncQuestionsService } from '@/modules/providers/services/async-questions.service.js';
import type { AnyRecord, FetchHistoryOptions, FetchHistoryResult, IProviderSessions, NormalizedMessage } from '@/shared/index.js';
import { AppError, prepareTranscriptMessages, readObjectRecord, sliceTailPage } from '@/shared/index.js';
import { readCodexLiveTurnIds } from '@/modules/providers/list/codex/codex-legacy-turns.reader.js';
import { getCodexSessionMessages } from '@/modules/providers/list/codex/codex-legacy-history.reader.js';
import { CodexMessageProjector } from '@/modules/providers/list/codex/codex-message.projector.js';
import { CodexHistoryReader, readCodexHistoryMode } from '@/modules/providers/list/codex/codex-history.reader.js';

const PROVIDER = 'codex';
/** Provider registry uses this facade for history, projection and edit boundaries. */
export class CodexSessionsProvider implements IProviderSessions {
  readonly historyPaging = 'cursor' as const;
  private readonly nativeHistory = new CodexHistoryReader();

  /**
   * Resolves the last turn to keep when the turn `anchorId` names is replaced.
   *
   * `thread/fork`'s `lastTurnId` is inclusive of the turn it names, which is
   * the same thing this contract's `resumeThroughId` means, so the answer is
   * simply the turn before the edited one. Editing the first prompt leaves
   * nothing to keep, and `null` is how that is reported.
   */
  async resolveEditAnchor(
    sessionId: string,
    anchorId: string,
  ): Promise<{ found: boolean; resumeThroughId: string | null }> {
    const session = sessionsDb.getSessionById(sessionId);
    const jsonlPath = session?.jsonl_path;
    if (!jsonlPath || !session?.provider_session_id) {
      return { found: false, resumeThroughId: null };
    }

    const liveTurnIds = await readCodexLiveTurnIds(jsonlPath);
    const anchorIndex = liveTurnIds.indexOf(anchorId);
    if (anchorIndex < 0) {
      return { found: false, resumeThroughId: null };
    }

    return {
      found: true,
      resumeThroughId: anchorIndex === 0 ? null : liveTurnIds[anchorIndex - 1],
    };
  }

  /**
   * Branches the conversation at `keepThroughId` and moves the session onto
   * the branch.
   *
   * Codex threads are append-only — the SDK resumes one at its tip and nothing
   * shortens it — so rewinding means copying the part being kept into a new
   * thread. The pre-edit thread stays on disk in full and is recorded as
   * superseded so the session indexer does not hand it back later.
   */
  async rewindSession(sessionId: string, keepThroughId: string | null): Promise<void> {
    const session = sessionsDb.getSessionById(sessionId);
    const supersededThreadId = session?.provider_session_id;
    if (!session || !supersededThreadId) {
      throw new AppError('This session has not produced a transcript yet.', {
        code: 'EDIT_SOURCE_NOT_READY',
        statusCode: 409,
      });
    }

    // Nothing of the conversation survives an edit to its first prompt, and
    // there is no such thing as a fork of no turns, so the session is simply
    // detached and the next run opens a new thread.
    if (keepThroughId === null) {
      sessionsDb.markProviderSessionSuperseded({
        providerSessionId: supersededThreadId,
        provider: PROVIDER,
        sessionId,
        jsonlPath: session.jsonl_path ?? null,
      });
      sessionsDb.detachProviderSession(sessionId);
      return;
    }

    const fork = await codexAppServer.forkThread({
      threadId: supersededThreadId,
      lastTurnId: keepThroughId,
      cwd: session.project_path ?? '',
    });

    sessionsDb.markProviderSessionSuperseded({
      providerSessionId: supersededThreadId,
      provider: PROVIDER,
      sessionId,
      jsonlPath: session.jsonl_path ?? null,
    });
    sessionsDb.repointSessionToProviderSession(sessionId, {
      providerSessionId: fork.threadId,
      jsonlPath: fork.path,
    });
  }
  private readonly projector = new CodexMessageProjector();
  private normalizeHistoryEntry(raw: AnyRecord, sessionId: string | null): NormalizedMessage[] { return this.projector.normalizeHistoryEntry(raw, sessionId); }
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
    const { limit = null, offset = 0 } = options;
    const session = sessionsDb.getSessionById(sessionId);
    if (session?.provider_session_id && await readCodexHistoryMode(session.jsonl_path) === 'paginated') {
      const version = sessionStateDb.get(sessionId).historyVersion;
      const result = await this.nativeHistory.read(sessionId, session.provider_session_id, version, options);
      if (sessionStateDb.get(sessionId).historyVersion !== version) throw new AppError('History changed while loading the page.', { code: 'HISTORY_CURSOR_STALE', statusCode: 409 });
      return result;
    }

    let result: Awaited<ReturnType<typeof getCodexSessionMessages>>;
    try {
      result = await getCodexSessionMessages(sessionId);
    } catch (error) {
      // A broken inherited snapshot must not masquerade as an empty thread.
      if (error instanceof AppError && error.code.startsWith('CODEX_HISTORY_SOURCE_')) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[CodexProvider] Failed to load session ${sessionId}:`, message);
      return { messages: [], total: 0, hasMore: false, offset: 0, limit: null };
    }

    const normalized: NormalizedMessage[] = [];
    for (const raw of result.messages) {
      normalized.push(...this.normalizeHistoryEntry(raw, sessionId));
    }

    const toolResultMap = new Map<string, NormalizedMessage>();
    for (const msg of normalized) {
      if (msg.kind === 'tool_result' && msg.toolId) {
        toolResultMap.set(msg.toolId, msg);
      }
    }
    for (const msg of normalized) {
      if (msg.kind === 'tool_use' && msg.toolId && toolResultMap.has(msg.toolId)) {
        const toolResult = toolResultMap.get(msg.toolId);
        if (toolResult) {
          msg.toolResult = { content: toolResult.content, isError: toolResult.isError };
        }
      }
    }

    // Everything the transcript draws, and nothing else — so a page of N rows
    // is N rows the user sees, and `total` counts the same thing.
    const transcript = prepareTranscriptMessages(normalized);
    const total = transcript.length;
    const normalizedOffset = Math.max(0, offset);
    const normalizedLimit = limit === null ? null : Math.max(0, limit);
    const { page, hasMore } = sliceTailPage(transcript, normalizedLimit, normalizedOffset);

    return {
      messages: page,
      total,
      hasMore,
      offset: normalizedOffset,
      limit: normalizedLimit,
      tokenUsage: result.tokenUsage,
    };
  }
}

export { extractCodexUserImages } from '@/modules/providers/list/codex/codex-user-images.decoder.js';
export { parseCodexExecScript } from '@/modules/providers/list/codex/codex-exec-script.parser.js';
export { cleanCodexShellOutput } from '@/modules/providers/list/codex/codex-shell-output.parser.js';
export { parseCodexPatch } from '@/modules/providers/list/codex/codex-patch.parser.js';
