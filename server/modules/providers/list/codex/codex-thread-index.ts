import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { AppError, readObjectRecord } from '@/shared/utils.js';

type PathRequest = {
  threadId: string;
  resolve: (path: string) => void;
  reject: (error: unknown) => void;
};

type IndexUpdate = {
  needsNativeRead: () => boolean;
  apply: (path: string | undefined) => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
};

// Limit across scans and watchers. Keep the native read pool independent:
// a slow filesystem operation must not hold a slot needed by an RPC.
const MAX_CONCURRENCY = 8;
let activeUpdates = 0;
const waitingUpdates: Array<() => void> = [];

async function applyBounded(update: IndexUpdate, path: string | undefined): Promise<unknown> {
  if (activeUpdates < MAX_CONCURRENCY) activeUpdates++;
  else await new Promise<void>(resolve => waitingUpdates.push(resolve));
  try {
    return await update.apply(path);
  } finally {
    const next = waitingUpdates.shift();
    if (next) next();
    else activeUpdates--;
  }
}

const threadUpdates = new Map<string, IndexUpdate[]>();
const pendingReads: PathRequest[] = [];
let reading = false;
let readTimer: ReturnType<typeof setTimeout> | undefined;

async function readPendingPaths(): Promise<void> {
  reading = true;
  try {
    // Scans and bursts of watcher events share one metadata-only connection.
    // It never resumes a thread or takes ownership of a running turn.
    await codexAppServer.withConnection(async ({ call }) => {
      while (pendingReads.length) {
        const requests = pendingReads.splice(0, MAX_CONCURRENCY);
        await Promise.all(requests.map(async (request) => {
          try {
            const result = readObjectRecord(await call('thread/read', {
              threadId: request.threadId, includeTurns: false,
            }));
            const thread = readObjectRecord(result?.thread);
            if (thread?.id !== request.threadId || typeof thread.path !== 'string' || !thread.path.trim()) {
              throw new AppError('Codex returned invalid current transcript metadata.', {
                code: 'CODEX_INDEX_METADATA_INVALID', statusCode: 502,
              });
            }
            request.resolve(thread.path);
          } catch (error) {
            request.reject(error);
          }
        }));
      }
    });
  } catch (error) {
    for (const request of pendingReads.splice(0)) request.reject(error);
  } finally {
    reading = false;
    if (pendingReads.length) scheduleReads();
  }
}

function scheduleReads(): void {
  if (reading || readTimer) return;
  readTimer = setTimeout(() => {
    readTimer = undefined;
    void readPendingPaths();
  }, 20);
}

function readCurrentPath(threadId: string): Promise<string> {
  return new Promise((resolve, reject) => {
    pendingReads.push({ threadId, resolve, reject });
    scheduleReads();
  });
}

async function applyThreadUpdates(threadId: string, queue: IndexUpdate[]): Promise<void> {
  try {
    while (queue.length) {
      const updates = queue.splice(0);
      let currentPath: string | undefined;
      try {
        // Evaluate every precondition even if an earlier one needs a read;
        // each update captures its own app/native mapping before the RPC.
        const reads = updates.map((update) => update.needsNativeRead());
        if (reads.some(Boolean)) currentPath = await readCurrentPath(threadId);
      } catch (error) {
        for (const update of updates) update.reject(error);
        continue;
      }
      for (const update of updates) {
        try { update.resolve(await applyBounded(update, currentPath)); }
        catch (error) { update.reject(error); }
      }
      // Events arriving during the lookup wait for a fresh lookup after
      // this batch commits, rather than reusing its potentially old result.
    }
  } finally {
    threadUpdates.delete(threadId);
  }
}

/** Codex's synchronizer uses this coordinator to order scans and watcher updates by native thread. */
export const codexThreadIndex = {
  synchronize<T>(
    threadId: string,
    needsNativeRead: () => boolean,
    apply: (currentPath: string | undefined) => Promise<T>,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const queued = threadUpdates.get(threadId);
      const queue = queued ?? [];
      queue.push({ needsNativeRead, apply, resolve: (value) => resolve(value as T), reject });
      if (!queued) {
        threadUpdates.set(threadId, queue);
        queueMicrotask(() => { void applyThreadUpdates(threadId, queue); });
      }
    });
  },
};
