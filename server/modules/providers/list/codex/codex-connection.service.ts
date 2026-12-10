import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { CodexRpcTransport } from '@/modules/providers/list/codex/codex-rpc.transport.js';
import type { CodexAppServerConnection, CodexProcessLaunch, ProviderSubmissionReceipt, ProviderSubmissionOutcome, CodexRequestIdentity } from '@/shared/index.js';
import { AppError, readLinuxProcessStartToken } from '@/shared/index.js';

type ConnectionEntry = { storageIdentity: string; transport: CodexRpcTransport; connection: CodexAppServerConnection; ready: Promise<void>; leases: number; idle?: ReturnType<typeof setTimeout> };

/** Used by the Codex client facade; separates process lifetime from individual turns. */
export class CodexConnectionService {
  private readonly receiptConnections = new Map<string, CodexRpcTransport>();
  private readonly maintenance = new Map<string, Promise<void>>();
  private readonly entries = new Map<string, ConnectionEntry>();

  constructor(private readonly idleTimeoutMs = 60_000) {}

  async withConnection<T>(launch: CodexProcessLaunch, run: (connection: CodexAppServerConnection) => Promise<T>, signal?: AbortSignal, owner?: string): Promise<T> {
    if (signal?.aborted) throw this.aborted();
    const storageIdentity = this.storageIdentity(launch);
    while (this.maintenance.has(storageIdentity)) await this.waitUntilReady(this.maintenance.get(storageIdentity)!, signal);
    // Include the effective environment without exposing credentials in map keys or logs.
    const context = JSON.stringify([launch.command, launch.args, Object.entries(launch.env).sort(([a], [b]) => a.localeCompare(b)), owner]);
    const key = owner === undefined ? undefined : createHash('sha256').update(context).digest('hex');
    let entry = key ? this.entries.get(key) : undefined;
    if (!entry?.transport.available) {
      const transport = new CodexRpcTransport(launch);
      this.receiptConnections.set(transport.connectionId, transport);
      while (this.receiptConnections.size > 256) this.receiptConnections.delete(this.receiptConnections.keys().next().value!);
      const connection: CodexAppServerConnection = {
        call: transport.call.bind(transport), onNotification: transport.onNotification.bind(transport), onExit: transport.onExit.bind(transport),
        onRequest: transport.onRequest.bind(transport), respond: transport.respond.bind(transport), reject: transport.reject.bind(transport),
        retain: () => {
          const retained = entry!;
          if (retained.idle) clearTimeout(retained.idle);
          retained.leases++;
          let released = false;
          return () => { if (!released) { released = true; retained.leases--; if (key && retained.leases === 0) this.armIdle(key, retained); } };
        },
      };
      entry = { storageIdentity, transport, connection, leases: 0, ready: transport.call('initialize', {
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
      return await run(leased.connection);
    } finally {
      signal?.removeEventListener('abort', abortDisposable);
      leased.leases--;
      if (!key) await leased.transport.close();
      else if (leased.leases === 0) this.armIdle(key, leased);
    }
  }

  private storageIdentity(launch: CodexProcessLaunch): string {
    const effectiveUserHome = launch.env.HOME ?? launch.env.USERPROFILE ?? os.homedir();
    return createHash('sha256').update(JSON.stringify([path.resolve(launch.env.CODEX_HOME ?? path.join(effectiveUserHome, '.codex')), launch.env.CODEX_SQLITE_HOME ?? null])).digest('hex');
  }

  /** Official store maintenance runs without a second SQLite writer and never interrupts a leased native task. */
  async withMaintenance<T>(launch: CodexProcessLaunch, run: () => Promise<T>): Promise<T> {
    const identity = this.storageIdentity(launch);
    const previous = this.maintenance.get(identity);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    this.maintenance.set(identity, gate);
    try {
      if (previous) await previous;
      const entries = [...this.entries.entries()].filter(([, entry]) => entry.storageIdentity === identity);
      if (entries.some(([, entry]) => entry.leases > 0 || entry.transport.hasPendingMutation)) throw new AppError('The Codex account has active work or pending writes. Wait for it to become idle before native maintenance.', { code: 'CODEX_ACCOUNT_BUSY', statusCode: 409 });
      for (const [key, entry] of entries) {
        this.entries.delete(key); if (entry.idle) clearTimeout(entry.idle);
        await entry.transport.close();
      }
      return await run();
    } finally { if (this.maintenance.get(identity) === gate) this.maintenance.delete(identity); release(); }
  }

  private armIdle(key: string, entry: ConnectionEntry): void {
    if (entry.idle) clearTimeout(entry.idle);
    entry.idle = setTimeout(() => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
      void entry.transport.close();
    }, this.idleTimeoutMs);
    entry.idle.unref();
  }

  releaseReceipt(receipt: ProviderSubmissionReceipt): void {
    const identity = receipt.payload as Partial<CodexRequestIdentity> | null;
    if (identity?.connectionId && Number.isSafeInteger(identity.requestId)) this.receiptConnections.get(identity.connectionId)?.releaseReceipt(identity.requestId!);
  }

  /** Mutation adapters recover late RPC responses; unknown receipts remain blocked while their writer may exist. */
  requestOutcome(receipt: ProviderSubmissionReceipt): ProviderSubmissionOutcome {
    const identity = receipt.payload as Partial<CodexRequestIdentity> | null;
    if (!identity || typeof identity.connectionId !== 'string' || !Number.isSafeInteger(identity.requestId)) return 'unknown';
    const outcome = this.receiptConnections.get(identity.connectionId)?.requestOutcome(identity.requestId!);
    if (outcome && outcome !== 'unknown') return outcome;
    if (identity.host !== os.hostname() || !Number.isSafeInteger(identity.pid) || identity.pid! <= 0) return 'unknown';
    try { process.kill(identity.pid!, 0); }
    catch (error) { return (error as NodeJS.ErrnoException).code === 'ESRCH' ? 'closed' : 'unknown'; }
    const currentStart = readLinuxProcessStartToken(identity.pid!);
    return identity.processStart && currentStart && identity.processStart !== currentStart ? 'closed' : 'unknown';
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
