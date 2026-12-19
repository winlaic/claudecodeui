import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import readline from 'node:readline';

import { asyncQuestionsService } from '@/modules/providers/services/async-questions.service.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import { CodexHistoryPageCache } from '@/modules/providers/list/codex/codex-history-page-cache.js';
import { projectStoredCodexItem } from '@/modules/providers/list/codex/codex-item.projector.js';
import type { FetchHistoryOptions, FetchHistoryResult, NormalizedMessage } from '@/shared/types.js';
import { AppError, prepareTranscriptMessages } from '@/shared/index.js';

import type { ThreadItemsListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadItemsListResponse.js';

type HistoryPosition = {
  sessionId: string; threadId: string; version: number;
  nativeCursor: string | null; buffered: NormalizedMessage[]; exhausted: boolean;
  loaded: number; createdAt: number;
  // Descending pagination can encounter answers before their questions. Keep
  // only reply envelopes, scoped to this cursor's thread and history revision.
  replies: Map<string, { envelope: string; turnId: string }>;
};

/** Sessions use a bounded metadata read to select the native or legacy contract, without parsing full history. */
export async function readCodexHistoryMode(filePath: string | null): Promise<'paginated' | 'legacy'> {
  if (!filePath) return 'legacy';
  const stream = fs.createReadStream(filePath);
  const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      const row = JSON.parse(line) as { type: string; payload?: { history_mode?: string } };
      if (row.type === 'session_meta') return row.payload?.history_mode === 'paginated' ? 'paginated' : 'legacy';
      // Pre-paginated transcripts may omit session_meta entirely.
      return 'legacy';
    }
    return 'legacy';
  } finally { lines.close(); stream.destroy(); }
}

/** Sessions facade reads modern history through native cursors; application cursors also retain projected page remainders. */
export class CodexHistoryReader {
  private readonly cursors = new Map<string, HistoryPosition>();
  private readonly pages = new CodexHistoryPageCache();

  async read(sessionId: string, threadId: string, version: number, options: FetchHistoryOptions = {}): Promise<FetchHistoryResult> {
    const limit = options.limit === undefined ? null : options.limit;
    const requested = options.cursor ? this.cursors.get(options.cursor) : undefined;
    if (options.cursor && (!requested || requested.threadId !== threadId || requested.sessionId !== sessionId || requested.version !== version)) {
      throw new AppError('History changed or the page cursor expired. Reload the conversation.', { code: 'HISTORY_CURSOR_STALE', statusCode: 409 });
    }
    const position: HistoryPosition = requested ? { ...requested, replies: new Map(requested.replies), buffered: [...requested.buffered] } : {
      sessionId, threadId, version, replies: new Map(), nativeCursor: null, buffered: [], exhausted: false, loaded: 0, createdAt: Date.now(),
    };
    return codexAppServer.withConnection(async (connection) => {
      const rpc = new CodexProtocolClient(connection);
      const primaryUsers = new Map<string, string | null>();
      const metadata = await rpc.call('thread/read', { threadId });
      if (metadata.thread.historyMode !== 'paginated') throw new AppError('This thread requires the legacy reader.', { code: 'HISTORY_FORMAT_CHANGED', statusCode: 409 });
      const readPage = async (): Promise<FetchHistoryResult> => {
        const rows: NormalizedMessage[] = [];
        // Old application clients can still address offsets; updated clients use bounded cursor reads.
        let skip = requested ? 0 : Math.max(0, options.offset ?? 0);
        while ((limit === null || rows.length < limit) && (!position.exhausted || position.buffered.length)) {
          if (!position.buffered.length) {
            const page = await rpc.call('thread/items/list', { threadId, cursor: position.nativeCursor, limit: 20, sortDirection: 'desc' });
            const entries = [...page.data].reverse();
            for (const entry of entries) {
              if (entry.item.type !== 'userMessage' || primaryUsers.has(entry.turnId)) continue;
              // A page can start halfway through a turn; its first user row may be a steer.
              let cursor: string | null = null;
              let first: string | null = null;
              do {
                const initial: ThreadItemsListResponse = await rpc.call('thread/items/list', { threadId, turnId: entry.turnId, cursor, limit: 20, sortDirection: 'asc' });
                first = initial.data.find((row) => row.item.type === 'userMessage')?.item.id ?? null;
                cursor = initial.nextCursor;
              } while (!first && cursor);
              primaryUsers.set(entry.turnId, first);
            }
            for (const { item, turnId } of entries) {
              if (item.type === 'agentMessage' && item.delivery === 'async' && item.questions?.length) {
                const group = asyncQuestionsService.record(sessionId, threadId, item.id, item.questions, turnId, version);
                if (!group) continue;
                const reply = position.replies.get(group.questions[0].id);
                if (reply) {
                  asyncQuestionsService.observeReply(sessionId, reply.envelope, reply.turnId, version);
                  for (const question of group.questions) position.replies.delete(question.id);
                }
              }
              if (item.type === 'userMessage') {
                for (const part of item.content) {
                  if (part.type !== 'text') continue;
                  asyncQuestionsService.observeReply(sessionId, part.text, turnId, version, (id, envelope) => {
                    if (!position.replies.has(id)) position.replies.set(id, { envelope, turnId });
                  });
                }
              }
            }
            position.buffered = prepareTranscriptMessages((await Promise.all(entries.map((entry) => projectStoredCodexItem(entry.item, {
              sessionId, threadId, turnId: entry.turnId, primaryInput: primaryUsers.get(entry.turnId) === entry.item.id,
              timestamp: new Date(entry.completedAtMs ?? entry.startedAtMs ?? metadata.thread.createdAt * 1000).toISOString(),
            })))).flat());
            position.nativeCursor = page.nextCursor;
            position.exhausted = page.nextCursor === null;
          }
          while (skip > 0 && position.buffered.length) { position.buffered.pop(); position.loaded++; skip--; }
          const remaining = limit === null ? position.buffered.length : Math.max(0, limit - rows.length);
          const take = Math.min(remaining, position.buffered.length);
          rows.unshift(...position.buffered.splice(position.buffered.length - take, take));
          position.loaded += take;
          if (position.exhausted && !position.buffered.length) break;
        }
        const hasMore = !position.exhausted || position.buffered.length > 0;
        let cursor: string | null = null;
        if (hasMore) {
          cursor = randomUUID();
          // Keep cursors immutable for independent tabs and repeated reads, with bounded memory.
          for (const [key, value] of this.cursors) if (Date.now() - value.createdAt > 15 * 60_000) this.cursors.delete(key);
          while (this.cursors.size >= 256) this.cursors.delete(this.cursors.keys().next().value!);
          this.cursors.set(cursor, { ...position, buffered: [...position.buffered], createdAt: Date.now() });
        }
        return { messages: rows, total: position.loaded, totalKnown: !hasMore, hasMore,
          offset: requested?.loaded ?? options.offset ?? 0, limit, cursor, historyVersion: version };
      };
      if (requested || (options.offset ?? 0) !== 0 || limit === null || !metadata.thread.path) return readPage();
      return this.pages.read({ sessionId, threadId, version, filePath: metadata.thread.path, limit,
        cursorValid: (cursor) => !cursor || this.cursors.has(cursor) }, readPage);
    });
  }

  invalidate(sessionId: string): void {
    this.pages.invalidate(sessionId);
    for (const [key, position] of this.cursors) if (position.sessionId === sessionId) this.cursors.delete(key);
  }
}
