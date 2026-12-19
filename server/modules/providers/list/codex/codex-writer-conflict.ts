import { AppError } from '@/shared/index.js';

/** The Codex runtime translates a definitively rejected resume into a recoverable input failure. */
export function identifyCodexWriterConflict(error: unknown, threadId: string | null | undefined): unknown {
  if (!(error instanceof AppError) || error.code !== 'CODEX_APP_SERVER_ERROR' || !threadId) return error;
  const details = error.details as Record<string, unknown> | undefined;
  // Native Codex currently exposes no dedicated RPC code for writer conflicts.
  if (!['thread/resume', 'thread/queue/list', 'thread/queue/add'].includes(String(details?.method)) || details?.outcome !== 'rejected'
    || error.message !== `thread ${threadId} already has an active writer`) return error;
  return new AppError(error.message, { code: 'CODEX_THREAD_WRITER_CONFLICT', statusCode: 409, details: { ...details, threadId } });
}
