import { stat } from 'node:fs/promises';

import type { ProviderSubmissionReceipt, CodexAppServerConnection } from '@/shared/index.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import { CodexConnectionService } from '@/modules/providers/list/codex/codex-connection.service.js';
import { createCodexProcessEnv, resolveCodexCli } from '@/modules/providers/list/codex/codex-cli.js';
import { AppError } from '@/shared/index.js';
import { askCodexSideQuestionOnConnection } from '@/modules/providers/list/codex/codex-side-question.provider.js';

/**
 * Minimal JSON-RPC client for `codex app-server`.
 *
 * Main chat leases identity-scoped connections across turns. Transport and
 * lifecycle live in separate components; temporary side conversations remain isolated.
 */


/**
 * One fork of a Codex thread.
 *
 * `path` is returned by the server rather than reconstructed: the rollout
 * lands in today's date directory, not next to the file it was copied from,
 * so deriving it from the source path would be wrong roughly every day.
 */
type CodexThreadFork = {
  threadId: string;
  path: string;
};

const connections = new CodexConnectionService();

/** Server shutdown consumes this through the providers barrel. */
export function closeCodexConnections(): Promise<void> { return connections.closeAll(); }

async function withAppServer<T>(
  run: (helpers: CodexAppServerConnection) => Promise<T>,
  signal?: AbortSignal,
  owner?: string,
): Promise<T> {
  return connections.withConnection(codexAppServer.resolveCommand(), run, signal, owner);
}

/** Used by Codex runtime and sessions providers for bidirectional chat, forks, edits and side questions. */
export const codexAppServer = {
  /** Model discovery uses a disposable process so refreshes reload native catalogs and never cancel chat connections. */
  async listModels() {
    return withAppServer(async (connection) => {
      const client = new CodexProtocolClient(connection);
      const models = [];
      const seenCursors = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await client.call('model/list', { cursor, limit: 100, includeHidden: false });
        models.push(...page.data);
        cursor = page.nextCursor ?? undefined;
        if (cursor) {
          if (seenCursors.has(cursor)) throw new Error('Codex repeated a model catalog cursor.');
          seenCursors.add(cursor);
        }
      } while (cursor);
      return models;
    }, AbortSignal.timeout(15_000));
  },
  /** Official migration owns the native store only after all account tasks and writes are idle. */
  withMaintenance<T>(run: () => Promise<T>): Promise<T> { return connections.withMaintenance(codexAppServer.resolveCommand(), run); },
  /** Native mutation adapters query private late-response receipts without repeating requests. */
  requestOutcome: (receipt: ProviderSubmissionReceipt) => connections.requestOutcome(receipt),
  releaseReceipt: (receipt: ProviderSubmissionReceipt) => connections.releaseReceipt(receipt),
  /** Provider shutdown and isolated integration tests release all pooled native processes. */
  closeConnections(): Promise<void> { return connections.closeAll(); },
  /** Main turns supply a runtime identity to lease a shared connection; temporary operations remain disposable. */
  withConnection<T>(run: (connection: CodexAppServerConnection) => Promise<T>, signal?: AbortSignal, executionIdentity = 'configured-account'): Promise<T> {
    return withAppServer(run, signal, executionIdentity);
  },
  /**
   * Resolves how to start the Codex that chats run, without its `app-server`
   * argument. That is never older than the bundled `@openai/codex`, the
   * version this protocol is known to work with (see codex-cli.ts). A
   * property on the exported object rather than a module function so tests
   * can swap in a fake app-server script, the same seam `forkThread` already
   * uses.
   */
  resolveCommand(): { command: string; args: string[]; env: NodeJS.ProcessEnv } {
    const cli = resolveCodexCli();
    if (!cli) {
      throw new AppError('The Codex CLI is not installed, so Codex conversations cannot be branched.', {
        code: 'CODEX_APP_SERVER_UNAVAILABLE',
        statusCode: 501,
      });
    }
    return { command: cli.command, args: cli.commandArgs, env: createCodexProcessEnv(cli) };
  },

  /**
   * Copies a thread into a new one that ends at `lastTurnId`, or copies the
   * whole thread when it is omitted.
   *
   * `lastTurnId` is inclusive of the turn it names, which is the same
   * convention the app's edit anchor uses ("the last row to keep").
   *
   * `cwd` decides the working directory recorded in the copy's `session_meta`,
   * and that field is what the session indexer keys a session's project off —
   * omitting it would file every fork under whatever directory this server
   * happens to be running from.
   */
  async forkThread(input: {
    threadId: string;
    lastTurnId?: string;
    cwd: string;
    onSubmitted?: (receipt: ProviderSubmissionReceipt) => void;
    onCreated?: (result: CodexThreadFork) => void;
  }): Promise<CodexThreadFork> {
    return codexAppServer.withConnection(async (connection) => {
      const result = await new CodexProtocolClient(connection).call('thread/fork', {
        threadId: input.threadId,
        deferGoalContinuation: true, excludeTurns: true,
        ...(input.lastTurnId ? { lastTurnId: input.lastTurnId } : {}),
        ...(input.cwd ? { cwd: input.cwd } : {}),
      }, input.onSubmitted) as { thread?: { id?: unknown; path?: unknown } } | undefined;

      const threadId = typeof result?.thread?.id === 'string' ? result.thread.id : '';
      const path = typeof result?.thread?.path === 'string' ? result.thread.path : '';
      if (!threadId || !path) {
        throw new AppError('Codex reported a fork without a thread id or transcript path.', {
          code: 'FORK_FAILED',
          statusCode: 502,
        });
      }

      input.onCreated?.({ threadId, path });

      // Confirmed rather than trusted: both callers are about to point a
      // database row at this file, and a row naming a transcript that is not
      // there is a session that can never be opened.
      try {
        await stat(path);
      } catch {
        throw new AppError('Codex reported a fork but wrote no transcript for it.', {
          code: 'FORK_FAILED',
          statusCode: 502,
        });
      }

      return { threadId, path };
    });
  },

  askSideQuestion(input: { threadId: string; cwd: string; model: string; question: string; signal: AbortSignal }, onDelta: (text: string) => void): Promise<string> {
    return codexAppServer.withConnection((connection) => askCodexSideQuestionOnConnection(connection, input, onDelta), input.signal);
  },
};
