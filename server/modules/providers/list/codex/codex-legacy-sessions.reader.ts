import { sessionsDb } from '@/modules/database/index.js';
import { getCodexSessionMessages } from '@/modules/providers/list/codex/codex-legacy-history.reader.js';
import { readCodexLiveTurnIds } from '@/modules/providers/list/codex/codex-legacy-turns.reader.js';
import { CodexMessageProjector } from '@/modules/providers/list/codex/codex-message.projector.js';
import type { FetchHistoryOptions, FetchHistoryResult, NormalizedMessage } from '@/shared/types.js';
import { AppError, prepareTranscriptMessages, sliceTailPage } from '@/shared/index.js';

/** Sessions facade and offline transcript tests consume this isolated file-format reader. */
export class CodexLegacySessionsReader {
  private readonly projector = new CodexMessageProjector();

  async resolveEditAnchor(sessionId: string, anchorId: string): Promise<{ found: boolean; resumeThroughId: string | null }> {
    const file = sessionsDb.getSessionById(sessionId)?.jsonl_path;
    const turns = file ? await readCodexLiveTurnIds(file) : [];
    const index = turns.indexOf(anchorId);
    return { found: index >= 0, resumeThroughId: index > 0 ? turns[index - 1] : null };
  }

  async fetchHistory(sessionId: string, options: FetchHistoryOptions = {}): Promise<FetchHistoryResult> {
    const { limit = null, offset = 0 } = options;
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
      normalized.push(...this.projector.normalizeHistoryEntry(raw, sessionId));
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
