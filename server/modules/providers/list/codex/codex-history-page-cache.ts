import fs from 'node:fs/promises';

import type { FetchHistoryResult } from '@/shared/index.js';

type CachedPage = { sessionId: string; identity: string; result: FetchHistoryResult; bytes: number };

/** CodexHistoryReader caches bounded native pages while their rollout identity and history revision remain unchanged. */
export class CodexHistoryPageCache {
  private readonly entries = new Map<string, CachedPage>();
  private bytes = 0;
  private readonly budget = 64 * 1024 * 1024;

  private async identity(filePath: string): Promise<string | null> {
    try { const stat = await fs.stat(filePath); return stat.isFile() ? JSON.stringify([stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs]) : null; }
    catch { return null; }
  }

  async read(input: { sessionId: string; threadId: string; version: number; filePath: string; limit: number; cursorValid: (cursor: string | null | undefined) => boolean },
    load: () => Promise<FetchHistoryResult>): Promise<FetchHistoryResult> {
    const key = JSON.stringify([input.sessionId, input.threadId, input.version, input.filePath, input.limit]);
    const identity = await this.identity(input.filePath);
    const cached = this.entries.get(key);
    if (identity !== null && cached?.identity === identity && input.cursorValid(cached.result.cursor)) {
      this.entries.delete(key); this.entries.set(key, cached);
      return cached.result;
    }
    if (cached) { this.bytes -= cached.bytes; this.entries.delete(key); }
    const result = await load();
    // A rollout may advance during native paging. Such a page remains valid for its caller but is not cached as the newer file's tail.
    if (identity === null || identity !== await this.identity(input.filePath)) return result;
    const bytes = Buffer.byteLength(JSON.stringify(result));
    if (bytes > this.budget) return result;
    const replaced = this.entries.get(key);
    if (replaced) this.bytes -= replaced.bytes;
    this.entries.set(key, { sessionId: input.sessionId, identity, result, bytes }); this.bytes += bytes;
    while (this.bytes > this.budget) {
      const oldest = this.entries.entries().next().value!;
      this.bytes -= oldest[1].bytes; this.entries.delete(oldest[0]);
    }
    return result;
  }

  invalidate(sessionId: string): void {
    for (const [key, page] of this.entries) if (page.sessionId === sessionId) { this.bytes -= page.bytes; this.entries.delete(key); }
  }
}
