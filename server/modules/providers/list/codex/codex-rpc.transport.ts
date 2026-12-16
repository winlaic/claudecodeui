import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import readline from 'node:readline';

import type { CodexAppServerConnection, CodexProcessLaunch, ProviderSubmissionReceipt, ProviderSubmissionOutcome, CodexRequestIdentity } from '@/shared/index.js';
import { AppError, readLinuxProcessStartToken } from '@/shared/index.js';

type RpcFrame = {
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
};

/** Used by the connection service and transport tests; owns frames and process I/O only. */
export class CodexRpcTransport implements CodexAppServerConnection {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly reader: readline.Interface;
  readonly connectionId = randomUUID();
  private readonly receipts = new Map<number, ProviderSubmissionOutcome>();
  private readonly pending = new Map<number, { settle(frame: RpcFrame): void }>();
  private readonly notifications = new Set<(method: string, params: unknown) => void>();
  private readonly requests = new Set<{ handler: (id: string | number, method: string, params: unknown) => void; threadId?: string }>();
  private readonly serverRequests = new Set<string | number>();
  private readonly exits = new Set<(reason: string) => void>();
  private nextId = 1;
  private exitReason: string | null = null;
  private stderr = '';
  private readonly exited: Promise<void>;

  constructor(launch: CodexProcessLaunch, private readonly requestTimeoutMs = 30_000) {
    // Existing callback consumers destructure connection helpers; retain their receiver.
    this.call = this.call.bind(this);
    this.onNotification = this.onNotification.bind(this);
    this.onRequest = this.onRequest.bind(this);
    this.onExit = this.onExit.bind(this);
    this.respond = this.respond.bind(this);
    this.reject = this.reject.bind(this);
    this.child = spawn(launch.command, [...launch.args, 'app-server'], { env: launch.env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.reader = readline.createInterface({ input: this.child.stdout });
    this.reader.on('line', (line) => this.receive(line));
    this.child.stderr.on('data', (chunk) => { this.stderr = (this.stderr + String(chunk)).slice(-2000); });
    this.child.stderr.on('error', () => {});
    this.child.stdin.on('error', (error) => this.fail(error.message));
    this.child.stdout.on('error', (error) => this.fail(error.message));
    this.child.on('error', (error) => this.fail(error.message));
    this.exited = new Promise((resolve) => this.child.once('close', (code, signal) => {
      this.fail(`codex app-server exited (code ${code ?? 'null'}, signal ${signal ?? 'null'})`);
      this.reader.close();
      for (const [id, outcome] of this.receipts) if (outcome === 'pending') this.receipts.set(id, 'closed');
      resolve();
    }));
  }

  /** Connection maintenance cannot close a native writer whose acknowledgement is still pending. */
  get hasPendingMutation(): boolean { return [...this.receipts.values()].some((outcome) => outcome === 'pending'); }

  get available(): boolean { return this.exitReason === null; }

  private receive(line: string): void {
    if (!line.trim()) return;
    let frame: RpcFrame;
    try { frame = JSON.parse(line) as RpcFrame; }
    catch { this.fail('Codex emitted an invalid JSON-RPC frame.'); return; }
    // Server requests and our responses can share the same numeric ID.
    if (typeof frame.method === 'string') {
      if (typeof frame.id === 'number' || typeof frame.id === 'string') {
        this.serverRequests.add(frame.id);
        const threadId = frame.params && typeof frame.params === 'object' && 'threadId' in frame.params ? frame.params.threadId : undefined;
        const handlers = [...this.requests].filter((entry) => entry.threadId === undefined || entry.threadId === threadId);
        if (!handlers.length) { this.reject(frame.id, `No interactive handler is attached for ${frame.method}.`); return; }
        // A scoped handler owns the request; global handlers are used only as a fallback.
        const handler = handlers.find((entry) => entry.threadId !== undefined) ?? handlers[0];
        try { handler.handler(frame.id, frame.method, frame.params); }
        catch (error) { this.reject(frame.id, error instanceof Error ? error.message : String(error)); }
      } else {
        for (const handler of this.notifications) handler(frame.method, frame.params);
      }
      return;
    }
    if (typeof frame.id === 'number') {
      if (this.receipts.get(frame.id) === 'pending') this.receipts.set(frame.id, frame.error ? 'rejected' : 'succeeded');
      this.pending.get(frame.id)?.settle(frame);
    }
  }

  private fail(reason: string): void {
    if (this.exitReason !== null) return;
    this.exitReason = reason;
    for (const [id, entry] of this.pending) entry.settle({ id, error: { message: reason } });
    this.pending.clear();
    this.serverRequests.clear();
    for (const handler of this.exits) handler(reason);
  }

  releaseReceipt(requestId: number): void { this.receipts.delete(requestId); }

  requestOutcome(requestId: number): ProviderSubmissionOutcome { return this.receipts.get(requestId) ?? 'unknown'; }

  call(method: string, params: unknown, onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<unknown> {
    if (!this.available) return Promise.reject(new AppError(`Codex app-server is unavailable: ${this.exitReason}`, { code: 'CODEX_APP_SERVER_UNAVAILABLE', statusCode: 502 }));
    if (onSubmitted) {
      if (this.receipts.size >= 256) return Promise.reject(new AppError('Too many native mutations await receipts.', { code: 'CODEX_RECEIPT_CAPACITY', statusCode: 429 }));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      if (onSubmitted) {
        const payload: CodexRequestIdentity = { connectionId: this.connectionId, requestId: id, host: os.hostname(), pid: this.child.pid, processStart: this.child.pid ? readLinuxProcessStartToken(this.child.pid) : undefined };
        this.receipts.set(id, 'pending');
        try { onSubmitted({ id: `${this.connectionId}:${id}`, payload }); }
        catch (error) { this.receipts.set(id, 'not-submitted'); reject(error); return; }
      }
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new AppError(`Codex did not answer ${method} within ${this.requestTimeoutMs}ms.`, {
          code: 'CODEX_APP_SERVER_TIMEOUT', statusCode: 504, details: { method, requestId: id, outcome: 'unknown' },
        }));
      }, this.requestTimeoutMs);
      this.pending.set(id, { settle: (frame) => {
        this.pending.delete(id);
        clearTimeout(timer);
        if (frame.error) {
          reject(new AppError(frame.error.message || `Codex rejected ${method}.`, {
            code: typeof frame.error.code === 'number' ? 'CODEX_APP_SERVER_ERROR' : 'CODEX_APP_SERVER_UNAVAILABLE',
            statusCode: 502, details: { method, requestId: id, rpcCode: frame.error.code, data: frame.error.data,
              outcome: typeof frame.error.code === 'number' ? 'rejected' : 'unknown',
              ...(frame.error.code === undefined && this.stderr ? { diagnostic: this.stderr.trim() } : {}) },
          }));
        } else resolve(frame.result);
      } });
      this.write({ id, method, params });
    });
  }

  notify(method: string, params: unknown): void { this.write({ method, params }); }

  private write(frame: RpcFrame): void {
    if (this.available) this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...frame })}\n`);
  }

  onNotification(handler: (method: string, params: unknown) => void): () => void {
    this.notifications.add(handler);
    return () => { this.notifications.delete(handler); };
  }

  onRequest(handler: (id: string | number, method: string, params: unknown) => void, threadId?: string): () => void {
    const entry = { handler, threadId };
    this.requests.add(entry);
    return () => { this.requests.delete(entry); };
  }

  onExit(handler: (reason: string) => void): () => void {
    if (this.exitReason) { handler(this.exitReason); return () => {}; }
    this.exits.add(handler);
    return () => { this.exits.delete(handler); };
  }

  respond(id: string | number, result: unknown): void {
    if (this.serverRequests.delete(id)) this.write({ id, result });
  }

  reject(id: string | number, message: string): void {
    if (this.serverRequests.delete(id)) this.write({ id, error: { code: -32601, message } });
  }

  /** Close is a connection lifecycle operation, never a substitute for turn/interrupt. */
  async close(): Promise<void> {
    this.fail('Codex connection was closed.');
    this.reader.close();
    if (this.child.exitCode === null && this.child.signalCode === null) this.child.kill();
    const force = setTimeout(() => this.child.kill('SIGKILL'), 2000);
    force.unref();
    try { await this.exited; } finally { clearTimeout(force); }
  }

}
