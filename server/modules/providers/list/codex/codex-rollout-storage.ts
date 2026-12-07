import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';

import { sessionsDb } from '@/modules/database/index.js';
import type { AnyRecord } from '@/shared/index.js';
import { AppError, readObjectRecord } from '@/shared/index.js';

function hasRolloutId(filePath: string, rolloutId: string): boolean {
  const name = path.basename(filePath);
  // Ordinary files use the thread ID; revert retains that thread ID and
  // appends an independent physical rollout ID after an underscore.
  return name.endsWith(`-${rolloutId}.jsonl`) || name.endsWith(`_${rolloutId}.jsonl`);
}

async function findFile(directory: string, rolloutId: string, depth: number): Promise<string | null> {
  let entries;
  try {
    entries = await fsp.readdir(directory, { withFileTypes: true });
  } catch { return null; }
  for (const entry of entries) {
    if ((entry.isFile() || entry.isSymbolicLink()) && hasRolloutId(entry.name, rolloutId)) {
      return path.join(directory, entry.name);
    }
  }
  if (depth > 0) {
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const found = await findFile(path.join(directory, entry.name), rolloutId, depth - 1);
      if (found) return found;
    }
  }
  return null;
}

async function findHistorySource(filePath: string, rolloutId: string): Promise<string | null> {
  // The app index is keyed by stable thread ID. It is a valid shortcut only
  // when its current file also has the physical ID recorded in history_base.
  const indexed = sessionsDb.getSessionByProviderSessionId(rolloutId);
  if (indexed?.provider === 'codex' && indexed.jsonl_path && hasRolloutId(indexed.jsonl_path, rolloutId)) {
    try {
      if ((await fsp.stat(indexed.jsonl_path)).isFile()) return indexed.jsonl_path;
    } catch { /* The native CLI can archive a source without updating the app index. */ }
  }
  let directory = path.dirname(filePath);
  const sibling = await findFile(directory, rolloutId, 0);
  if (sibling) return sibling;
  while (path.dirname(directory) !== directory) {
    if (path.basename(directory) === 'sessions' || path.basename(directory) === 'archived_sessions') {
      for (const storage of ['sessions', 'archived_sessions']) {
        const found = await findFile(path.join(path.dirname(directory), storage), rolloutId, 3);
        if (found) return found;
      }
      break;
    }
    directory = path.dirname(directory);
  }
  return null;
}

async function* readPhysicalLines(filePath: string, endByteOffset?: number): AsyncGenerator<string> {
  const stream = fs.createReadStream(filePath, { ...(endByteOffset !== undefined ? { end: endByteOffset - 1 } : {}) });
  const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });
  try {
    yield* lines;
  } finally {
    lines.close();
    stream.destroy();
  }
}

/** Resolve the same frozen sources for history reading and search candidate selection. */
async function* readSources(filePath: string, endByteOffset?: number, ancestors = new Set<string>()): AsyncGenerator<{ filePath: string; endByteOffset?: number }> {
  const canonicalPath = await fsp.realpath(filePath);
  if (ancestors.has(canonicalPath) || ancestors.size >= 128) {
    throw new AppError('Codex history contains a cyclic or excessively deep source chain.', {
      code: 'CODEX_HISTORY_SOURCE_INVALID', statusCode: 502,
    });
  }
  if (endByteOffset !== undefined) {
    if ((await fsp.stat(canonicalPath)).size < endByteOffset) {
      throw new AppError('The source transcript is shorter than the Codex history snapshot.', {
        code: 'CODEX_HISTORY_SOURCE_INVALID', statusCode: 502,
      });
    }
    if (endByteOffset === 0) return;
  }
  const nextAncestors = new Set(ancestors).add(canonicalPath);
  for await (const line of readPhysicalLines(canonicalPath, endByteOffset)) {
    let entry: AnyRecord | undefined;
    try { entry = readObjectRecord(JSON.parse(line)) ?? undefined; } catch { /* Skip malformed metadata rows. */ }
    if (entry?.type === 'session_meta') {
      const payload = readObjectRecord(entry.payload);
      if (payload?.history_base != null) {
        const base = readObjectRecord(payload.history_base);
        // Despite its historical name, thread_id is a rollout ID in the
        // native protocol, including snapshots of a reverted same-thread file.
        const rolloutId = typeof base?.thread_id === 'string' ? base.thread_id.trim() : '';
        const offset = base?.end_byte_offset;
        if (!rolloutId || !/^[a-zA-Z0-9-]+$/.test(rolloutId)
          || typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) {
          throw new AppError('Codex history has an invalid source boundary.', {
            code: 'CODEX_HISTORY_SOURCE_INVALID', statusCode: 502,
          });
        }
        const sourcePath = await findHistorySource(canonicalPath, rolloutId);
        if (!sourcePath) {
          throw new AppError('The source transcript referenced by this Codex history is unavailable.', {
            code: 'CODEX_HISTORY_SOURCE_UNAVAILABLE', statusCode: 502,
          });
        }
        yield* readSources(sourcePath, offset, nextAncestors);
      }
      break;
    }
  }
  yield { filePath: canonicalPath, endByteOffset };
}

async function* readLines(filePath: string): AsyncGenerator<string> {
  for await (const source of readSources(filePath)) {
    yield* readPhysicalLines(source.filePath, source.endByteOffset);
  }
}

async function getSourcePaths(filePath: string): Promise<string[]> {
  const paths: string[] = [];
  for await (const source of readSources(filePath)) paths.push(source.filePath);
  return paths;
}

/** Codex history, edit anchors, subagent discovery and conversation search share this frozen-source adapter. */
export const codexRolloutStorage = { findFile, readLines, getSourcePaths };
