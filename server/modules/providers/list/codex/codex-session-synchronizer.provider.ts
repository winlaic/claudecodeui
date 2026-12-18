import os from 'node:os';
import path from 'node:path';
import { open } from 'node:fs/promises';

import { sessionsDb } from '@/modules/database/index.js';
import { codexThreadIndex } from '@/modules/providers/list/codex/codex-thread-index.js';
import { asyncQuestionsService } from '@/modules/providers/services/async-questions.service.js';
import { sessionHistoryCache } from '@/modules/providers/services/session-history-cache.service.js';
import {
  AppError,
  buildLookupMap,
  extractFirstValidJsonlData,
  findFilesRecursivelyCreatedAfter,
  normalizeSessionName,
  readFileTimestamps,
} from '@/shared/utils.js';
import type { IProviderSessionSynchronizer } from '@/shared/interfaces.js';

// Assemble complete lines before decoding so a split UTF-8 character is safe.
async function* readLinesBackwards(filePath: string): AsyncGenerator<string> {
  const file = await open(filePath, 'r');
  try {
    let end = (await file.stat()).size;
    const fragments: Buffer[] = [];
    while (end > 0) {
      const start = Math.max(0, end - 64 * 1024);
      const block = Buffer.allocUnsafe(end - start);
      let filled = 0;
      while (filled < block.length) {
        const { bytesRead } = await file.read(block, filled, block.length - filled, start + filled);
        if (!bytesRead) return;
        filled += bytesRead;
      }
      let right = block.length;
      for (let i = right - 1; i >= 0; i--) {
        if (block[i] !== 10) continue;
        fragments.push(block.subarray(i + 1, right));
        yield Buffer.concat(fragments.reverse()).toString('utf8');
        fragments.length = 0;
        right = i;
      }
      fragments.push(block.subarray(0, right));
      end = start;
    }
    if (fragments.length) yield Buffer.concat(fragments.reverse()).toString('utf8');
  } finally {
    await file.close();
  }
}

type ParsedSession = {
  sessionId: string;
  projectPath: string;
  filePath: string;
  historyMode: string;
};

/**
 * The provider registry uses this indexer for Codex scans and filesystem notifications.
 */
export class CodexSessionSynchronizer implements IProviderSessionSynchronizer {
  private readonly provider = 'codex' as const;
  private readonly codexHome = path.join(os.homedir(), '.codex');

  /**
   * Scans ~/.codex/sessions and upserts discovered sessions into DB.
   */
  async synchronize(since?: Date): Promise<number> {
    const nameMap = await buildLookupMap(path.join(this.codexHome, 'session_index.jsonl'), 'id', 'thread_name');
    const files = await findFilesRecursivelyCreatedAfter(
      path.join(this.codexHome, 'sessions'),
      '.jsonl',
      since ?? null
    );

    const candidatesByThread = new Map<string, ParsedSession[]>();
    for (const filePath of files) {
      const parsed = await this.readSessionFile(filePath);
      if (!parsed) continue;
      const candidates = candidatesByThread.get(parsed.sessionId) ?? [];
      candidates.push(parsed);
      candidatesByThread.set(parsed.sessionId, candidates);
    }

    // Wait for all updates before surfacing a failure, so the scan cursor and
    // orphan pruning cannot race work from a partially failed scan.
    const results = await Promise.allSettled([...candidatesByThread.values()]
      .map((candidates) => this.synchronizeThread(candidates, nameMap)));
    const failure = results.find((result) => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
    return results.filter((result) => result.status === 'fulfilled' && result.value !== null).length;
  }

  /**
   * Parses and upserts one Codex session JSONL file.
   */
  async synchronizeFile(filePath: string): Promise<string | null> {
    if (!filePath.endsWith('.jsonl')) {
      return null;
    }

    const nameMap = await buildLookupMap(path.join(this.codexHome, 'session_index.jsonl'), 'id', 'thread_name');
    const parsed = await this.readSessionFile(filePath);
    if (!parsed) {
      return null;
    }

    return this.synchronizeThread([parsed], nameMap);
  }

  private synchronizeThread(candidates: ParsedSession[], nameMap: Map<string, string>): Promise<string | null> {
    const threadId = candidates[0].sessionId;
    let expectedSessionId: string | undefined;
    const stillMapped = () => {
      if (!expectedSessionId) return true;
      const session = sessionsDb.getSessionById(expectedSessionId);
      return session?.provider === this.provider && session.provider_session_id === threadId;
    };
    return codexThreadIndex.synchronize(threadId, () => {
      const existing = sessionsDb.getSessionByProviderSessionId(threadId);
      expectedSessionId = existing?.session_id;
      if (sessionsDb.isProviderSessionSuperseded(threadId, this.provider)) return false;
      // Legacy singleton discovery works offline (missing history_mode means
      // legacy in Codex's SessionMeta). Paginated events also repair an
      // already-stale index, even when event and indexed paths are equal.
      return candidates.length > 1
        || Boolean(existing?.jsonl_path && existing.jsonl_path !== candidates[0].filePath)
        || candidates.some((candidate) => candidate.historyMode !== 'legacy');
    }, async (nativePath) => {
      if (!stillMapped() || sessionsDb.isProviderSessionSuperseded(threadId, this.provider)) return null;
      const previous = sessionsDb.getSessionByProviderSessionId(threadId);
      const currentPath = nativePath ?? previous?.jsonl_path ?? candidates[0].filePath;
      const current = candidates.find((candidate) => candidate.filePath === currentPath)
        ?? await this.readSessionFile(currentPath);
      if (!stillMapped() || sessionsDb.isProviderSessionSuperseded(threadId, this.provider)) return null;
      if (!current || current.sessionId !== threadId) {
        throw new AppError('The current Codex transcript does not belong to this thread.', {
          code: 'CODEX_INDEX_METADATA_INVALID', statusCode: 502,
        });
      }
      const retired = previous?.jsonl_path && previous.jsonl_path !== currentPath
        ? await asyncQuestionsService.findRetired(previous.session_id, threadId, currentPath)
        : [];
      const sessionName = await this.resolveSessionName(current, nameMap);
      const timestamps = await readFileTimestamps(currentPath);
      if (!stillMapped() || sessionsDb.isProviderSessionSuperseded(threadId, this.provider)) return null;
      if (!timestamps.updatedAt) {
        throw new AppError('The current Codex transcript is unavailable; its index was preserved.', {
          code: 'CODEX_INDEX_TRANSCRIPT_UNAVAILABLE', statusCode: 503,
        });
      }
      const sessionId = sessionsDb.createSession(threadId, this.provider, current.projectPath,
        sessionName, timestamps.createdAt, timestamps.updatedAt, currentPath);
      if (previous?.jsonl_path !== currentPath) sessionHistoryCache.invalidate(sessionId);
      for (const question of retired) asyncQuestionsService.retire(question);
      return sessionId;
    });
  }

  /**
   * Extracts session metadata from one Codex JSONL session file.
   */
  private async readSessionFile(
    filePath: string,
  ): Promise<ParsedSession | null> {
    const parsed = await extractFirstValidJsonlData(filePath, (rawData) => {
      const data = rawData as Record<string, unknown>;
      const payload = data.payload as Record<string, unknown> | undefined;
      const sessionId = typeof payload?.id === 'string' ? payload.id : undefined;
      const projectPath = typeof payload?.cwd === 'string' ? payload.cwd : undefined;

      if (!sessionId || !projectPath) {
        return null;
      }

      return {
        sessionId,
        projectPath,
        filePath,
        historyMode: typeof payload?.history_mode === 'string' ? payload.history_mode : 'legacy',
        isSubagent: payload ? this.isSubagentSessionMeta(payload) : false,
      };
    });

    if (!parsed || parsed.isSubagent) {
      return null;
    }

    // A thread a session was edited off is left on disk on purpose, but it is
    // nobody's conversation any more. Re-indexing it would add a sidebar entry
    // for the version the user edited away from — and for a session that was
    // itself discovered from disk, whose app id is its original thread id, it
    // would hand the row back to that thread.
    if (sessionsDb.isProviderSessionSuperseded(parsed.sessionId, this.provider)) {
      return null;
    }

    return parsed;
  }

  private async resolveSessionName(parsed: ParsedSession, nameMap: Map<string, string>): Promise<string | undefined> {
    // App-created sessions are keyed by an app id, so disk-discovered provider
    // ids must be resolved through the provider-id mapping first.
    const existingSession = sessionsDb.getSessionByProviderSessionId(parsed.sessionId)
      ?? sessionsDb.getSessionById(parsed.sessionId);
    const existingSessionName = existingSession?.custom_name;
    if (existingSessionName && existingSessionName !== 'Untitled Codex Session') {
      return normalizeSessionName(existingSessionName, 'Untitled Codex Session');
    }

    let sessionName = nameMap.get(parsed.sessionId);
    if (!sessionName) {
      sessionName = await this.extractLastAgentMessageFromEnd(parsed.filePath);
    }

    return normalizeSessionName(sessionName, 'Untitled Codex Session');
  }

  /**
   * Returns true when a session_meta payload belongs to a Codex sub-agent
   * thread (Codex >=0.144 collaboration spawn_agent, review, compact, etc.).
   * Sub-agent rollouts live in the same sessions tree as user sessions, so
   * they must be skipped here to stay out of the sidebar — the Codex
   * equivalent of the Claude synchronizer's subagent transcript skip.
   * Top-level sessions carry thread_source "user" and a string source
   * ("exec"/"cli"); sub-agents carry thread_source "subagent" and an object
   * source keyed by "subagent".
   */
  private isSubagentSessionMeta(payload: Record<string, unknown>): boolean {
    if (payload.thread_source === 'subagent') {
      return true;
    }

    const source = payload.source;
    return typeof source === 'object' && source !== null && 'subagent' in source;
  }

  private async extractLastAgentMessageFromEnd(filePath: string): Promise<string | undefined> {
    try {
      for await (const raw of readLinesBackwards(filePath)) {
        const line = raw.trim();
        if (!line) {
          continue;
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          continue;
        }

        const data = parsed as Record<string, unknown>;
        const eventType = typeof data.type === 'string' ? data.type : undefined;
        const payload = data.payload as Record<string, unknown> | undefined;
        const payloadType = typeof payload?.type === 'string' ? payload.type : undefined;
        const lastAgentMessage = typeof payload?.last_agent_message === 'string'
          ? payload.last_agent_message
          : undefined;

        if (eventType === 'event_msg' && payloadType === 'task_complete' && lastAgentMessage?.trim()) {
          return lastAgentMessage;
        }
      }
    } catch {
      // Ignore missing/unreadable files so sync can continue.
    }

    return undefined;
  }
}
