import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

import { sessionsDb } from '@/modules/database/index.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';
import { AppError } from '@/shared/index.js';

const runFile = promisify(execFile);
const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Writer = { pid: number; executable: string; startedAt: string; cwd: string | null; threadIds: string[] };
type Preview = { sessionId: string; threadId: string; writer: Writer | null; expiresAt: number };
const previews = new Map<string, Preview>();

function conflict(message: string): AppError {
  return new AppError(message, { code: 'WRITER_RECOVERY_CHANGED', statusCode: 409 });
}

function threadFor(sessionId: string): string {
  const session = sessionsDb.getSessionById(sessionId);
  if (!session) throw new AppError('Session was not found.', { code: 'SESSION_NOT_FOUND', statusCode: 404 });
  if (session.provider !== 'codex' || !session.provider_session_id || !THREAD_ID.test(session.provider_session_id)) {
    throw new AppError('Writer recovery is only available for an existing Codex thread.', { code: 'WRITER_RECOVERY_UNAVAILABLE', statusCode: 409 });
  }
  return session.provider_session_id;
}

async function command(file: string, args: string[], emptyOnExitOne = false): Promise<string> {
  try { return (await runFile(file, args, { timeout: 3000, maxBuffer: 2 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C' } })).stdout; }
  catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string };
    if (emptyOnExitOne && failure.code === 1 && !failure.stdout && !failure.stderr) return '';
    throw new AppError('Could not verify the Codex writer process. No process was terminated.', { code: 'WRITER_INSPECTION_FAILED', statusCode: 503 });
  }
}

function sameWriter(left: Writer | null, right: Writer | null): boolean {
  return JSON.stringify(left && [left.pid, left.executable, left.startedAt, left.threadIds])
    === JSON.stringify(right && [right.pid, right.executable, right.startedAt, right.threadIds]);
}

/** Provider recovery routes inspect native lock holders and terminate only the exact process explicitly previewed by the user. */
export const sessionWriterRecoveryService = {
  /** Preview and confirmation share this OS inspection; tests replace it without signalling a real Codex process. */
  async inspect(threadId: string): Promise<Writer | null> {
    if (process.platform !== 'darwin' && process.platform !== 'linux') {
      throw new AppError('Writer process inspection is currently available on macOS and Linux.', { code: 'WRITER_RECOVERY_UNAVAILABLE', statusCode: 501 });
    }
    if (!THREAD_ID.test(threadId)) throw conflict('The native thread identifier is invalid.');
    const { env } = codexAppServer.resolveCommand();
    const home = path.resolve(env.CODEX_HOME ?? path.join(env.HOME ?? env.USERPROFILE ?? os.homedir(), '.codex'));
    const lock = path.join(home, 'thread-writer-locks', `${threadId}.lock`);
    try {
      if (!(await lstat(lock)).isFile()) throw conflict('The writer lock is not a regular file.');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    const lsof = process.platform === 'darwin' ? '/usr/sbin/lsof' : 'lsof';
    const output = await command(lsof, ['-nP', '-Fpn', '--', lock], true);
    const pids = [...new Set(output.split('\n').filter(line => /^p\d+$/.test(line)).map(line => Number(line.slice(1))))];
    if (pids.length === 0) return null;
    if (pids.length !== 1) throw conflict('Several processes have this lock open. Automatic termination is unavailable.');
    const pid = pids[0];
    const identity = (await command('/bin/ps', ['-ww', '-p', String(pid), '-o', 'uid=', '-o', 'lstart=', '-o', 'comm='], true)).trim();
    if (!identity) return null;
    const match = /^(\d+)\s+(.{24})\s+(.+)$/.exec(identity);
    if (!match || Number(match[1]) !== process.getuid?.() || path.basename(match[3]) !== 'codex' || pid === process.pid) {
      throw conflict('The lock holder could not be verified as your Codex process. No process was terminated.');
    }
    const files = await command(lsof, ['-nP', '-a', '-p', String(pid), '-Ffn'], true);
    if (!files) return null;
    const lines = files.split('\n');
    const threadIds = [...new Set(lines.flatMap(line => {
      const file = /^n.*\/thread-writer-locks\/([^/]+)\.lock$/.exec(line);
      return file && THREAD_ID.test(file[1]) ? [file[1]] : [];
    }))].sort();
    if (!threadIds.includes(threadId)) throw conflict('The writer changed during inspection. Please inspect it again.');
    const cwdIndex = lines.indexOf('fcwd');
    return { pid, executable: match[3], startedAt: match[2], cwd: cwdIndex >= 0 && lines[cwdIndex + 1]?.startsWith('n') ? lines[cwdIndex + 1].slice(1) : null, threadIds };
  },
  async preview(sessionId: string) {
    for (const [token, preview] of previews) if (preview.expiresAt <= Date.now()) previews.delete(token);
    if (previews.size >= 100) throw conflict('Too many open confirmations. Please close an earlier confirmation and try again.');
    const threadId = threadFor(sessionId);
    const writer = await this.inspect(threadId);
    const token = randomUUID();
    const preview = { sessionId, threadId, writer, expiresAt: Date.now() + 60_000 };
    previews.set(token, preview);
    return { token, threadId, writer, expiresAt: preview.expiresAt };
  },
  async terminate(sessionId: string, token: string): Promise<void> {
    const preview = previews.get(token);
    // A confirmation is single-use and cannot authorize a changed thread or a replacement process.
    if (!preview || preview.sessionId !== sessionId) throw conflict('This confirmation is no longer valid. Please inspect the writer again.');
    previews.delete(token);
    if (preview.expiresAt <= Date.now()) throw conflict('This confirmation expired. Please inspect the writer again.');
    const lease = await sessionExecutionService.acquireSessionWrite(sessionId);
    try {
      if (threadFor(sessionId) !== preview.threadId) throw conflict('The conversation thread changed. Please inspect it again.');
      const current = await this.inspect(preview.threadId);
      if (!current) return;
      if (!sameWriter(preview.writer, current)) throw conflict('The writer or its other sessions changed. Please review the new writer before continuing.');
      // SIGTERM lets Codex release its OS lock; never unlink locks or force-kill a shared app.
      try { process.kill(current.pid, 'SIGTERM'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw new AppError('The Codex writer could not be stopped.', { code: 'WRITER_STOP_FAILED', statusCode: 409 }); }
      const deadline = Date.now() + 5000;
      do {
        const remaining = await this.inspect(preview.threadId);
        if (!remaining) return;
        if (!sameWriter(current, remaining)) throw conflict('Another writer acquired this thread. Please inspect it again.');
        await delay(150);
      } while (Date.now() < deadline);
      throw new AppError('Codex has not released the writer lock yet. Your message is preserved; inspect it again after Codex finishes stopping.', { code: 'WRITER_STOP_TIMEOUT', statusCode: 409 });
    } finally { lease.release(); }
  },
};
