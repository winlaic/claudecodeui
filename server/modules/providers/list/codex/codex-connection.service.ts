import { createHash } from 'node:crypto';

import { CodexRpcTransport } from '@/modules/providers/list/codex/codex-rpc.transport.js';
import type { CodexAppServerConnection, CodexProcessLaunch } from '@/shared/types.js';
import { AppError } from '@/shared/utils.js';

type ConnectionEntry = { transport: CodexRpcTransport; ready: Promise<void>; leases: number; idle?: ReturnType<typeof setTimeout> };

/** Used by the Codex client facade; separates process lifetime from individual turns. */
export class CodexConnectionService {
  private readonly entries = new Map<string, ConnectionEntry>();

  constructor(private readonly idleTimeoutMs = 60_000) {}

  async withConnection<T>(launch: CodexProcessLaunch, run: (connection: CodexAppServerConnection) => Promise<T>, signal?: AbortSignal, owner?: string): Promise<T> {
    if (signal?.aborted) throw this.aborted();
    // Include the effective environment without exposing credentials in map keys or logs.
    const context = JSON.stringify([launch.command, launch.args, Object.entries(launch.env).sort(([a], [b]) => a.localeCompare(b)), owner]);
    const key = owner === undefined ? undefined : createHash('sha256').update(context).digest('hex');
    let entry = key ? this.entries.get(key) : undefined;
    if (!entry?.transport.available) {
      const transport = new CodexRpcTransport(launch);
      entry = { transport, leases: 0, ready: transport.call('initialize', {
        clientInfo: { name: 'cloudcli', title: 'CloudCLI', version: '1.37.12' },
        capabilities: { experimentalApi: true, requestAttestation: false },
      }).then(() => { transport.notify('initialized', {}); }) };
      void entry.ready.catch(() => {});
      if (key) this.entries.set(key, entry);
    }
    const leased = entry;
    if (leased.idle) clearTimeout(leased.idle);
    leased.leases++;
    // Only disposable clients cancel their process on abort; shared turns interrupt natively.
    const abortDisposable = () => { if (!key) void leased.transport.close(); };
    signal?.addEventListener('abort', abortDisposable, { once: true });
    try {
      await this.waitUntilReady(leased.ready, signal);
      if (signal?.aborted) throw this.aborted();
      return await run(leased.transport);
    } finally {
      signal?.removeEventListener('abort', abortDisposable);
      leased.leases--;
      if (!key) await leased.transport.close();
      else if (leased.leases === 0) {
        leased.idle = setTimeout(() => {
          if (this.entries.get(key) === leased) this.entries.delete(key);
          void leased.transport.close();
        }, this.idleTimeoutMs);
        leased.idle.unref();
      }
    }
  }

  private aborted(): AppError { return new AppError('Codex operation was aborted.', { code: 'CODEX_APP_SERVER_ABORTED', statusCode: 499 }); }

  private waitUntilReady(ready: Promise<void>, signal?: AbortSignal): Promise<void> {
    if (!signal) return ready;
    if (signal.aborted) return Promise.reject(this.aborted());
    return new Promise((resolve, reject) => {
      const aborted = () => { signal.removeEventListener('abort', aborted); reject(this.aborted()); };
      signal.addEventListener('abort', aborted, { once: true });
      void ready.then(() => { signal.removeEventListener('abort', aborted); resolve(); }, (error) => {
        signal.removeEventListener('abort', aborted);
        reject(error);
      });
    });
  }

  async closeAll(): Promise<void> {
    const entries = [...this.entries.values()];
    this.entries.clear();
    for (const entry of entries) if (entry.idle) clearTimeout(entry.idle);
    await Promise.all(entries.map((entry) => entry.transport.close()));
  }
}
