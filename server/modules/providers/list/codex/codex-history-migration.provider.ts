import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';

import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import type { IProviderHistoryMigration, ProviderHistoryReference, ProviderSubmissionReceipt, ProviderSubmissionOutcome, SessionMigrationReport } from '@/shared/index.js';
import { AppError, readLinuxProcessStartToken } from '@/shared/index.js';

type MigrationProcess = { host: string; pid: number; processStart?: string };

/** Provider migration services call the bundled official tool; source files are never rewritten by application code. */
export class CodexHistoryMigrationProvider implements IProviderHistoryMigration {
  private readonly outcomes = new Map<string, ProviderSubmissionOutcome>();
  inspect(reference: ProviderHistoryReference): Promise<SessionMigrationReport> { return this.run(reference, false); }
  apply(reference: ProviderHistoryReference, submitted: (receipt: ProviderSubmissionReceipt) => void): Promise<SessionMigrationReport> { return codexAppServer.withMaintenance(() => this.run(reference, true, submitted)); }
  outcome(receipt: ProviderSubmissionReceipt): ProviderSubmissionOutcome {
    const known = this.outcomes.get(receipt.id); if (known && known !== 'pending') return known;
    const processInfo = receipt.payload as Partial<MigrationProcess>;
    if (processInfo.host !== os.hostname() || !Number.isSafeInteger(processInfo.pid) || processInfo.pid! < 1) return 'unknown';
    try { process.kill(processInfo.pid!, 0); } catch (error) { return (error as NodeJS.ErrnoException).code === 'ESRCH' ? 'closed' : 'unknown'; }
    const start = readLinuxProcessStartToken(processInfo.pid!);
    return start && processInfo.processStart && start !== processInfo.processStart ? 'closed' : 'pending';
  }
  private run(reference: ProviderHistoryReference, apply: boolean, submitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<SessionMigrationReport> {
    const launch = codexAppServer.resolveCommand();
    return new Promise((resolve, reject) => {
      const id = randomUUID();
      const child = spawn(launch.command, [...launch.args, 'migrate-rollouts', '--json', '--thread', reference.nativeSessionId, ...(apply ? ['--apply'] : [])], { env: launch.env, cwd: reference.projectPath || undefined, stdio: ['ignore', 'pipe', 'pipe'] });
      let output = ''; let diagnostic = ''; let timedOut = false;
      const timeout = setTimeout(() => { timedOut = true; child.kill(); }, 120_000);
      child.stdout.on('data', (chunk) => { output += String(chunk); if (output.length > 10 * 1024 * 1024) child.kill(); });
      child.stderr.on('data', (chunk) => { diagnostic = (diagnostic + String(chunk)).slice(-2000); });
      child.once('spawn', () => {
        if (submitted) {
          this.outcomes.set(id, 'pending');
          while (this.outcomes.size > 256) this.outcomes.delete(this.outcomes.keys().next().value!);
          try { submitted({ id, payload: { host: os.hostname(), pid: child.pid!, processStart: readLinuxProcessStartToken(child.pid!) } satisfies MigrationProcess }); }
          catch (error) { child.kill(); reject(error); }
        }
      });
      child.once('error', (error) => { clearTimeout(timeout); this.outcomes.set(id, 'not-submitted'); reject(error); });
      child.once('close', (code) => {
        clearTimeout(timeout); this.outcomes.set(id, code === 0 ? 'succeeded' : 'closed');
        if (timedOut) { reject(new AppError('Official migration timed out. Reconcile the native format before trying again.', { code: 'MIGRATION_TIMEOUT', statusCode: 504 })); return; }
        try {
          const report = JSON.parse(output) as { outcomes: Array<{ thread_id: string; status: SessionMigrationReport['status']; bytes_processed: number; message: string | null }> };
          const entry = report.outcomes.find((entry) => entry.thread_id === reference.nativeSessionId);
          if (!entry) throw new Error('The official report does not identify the selected thread.');
          resolve({ status: entry.status, bytesProcessed: entry.bytes_processed, message: entry.message ?? undefined });
        } catch { reject(new AppError(`The official migration produced no usable report. ${diagnostic}`, { code: 'MIGRATION_FAILED', statusCode: 502 })); }
      });
    });
  }
}
