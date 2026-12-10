import type { CodexAppServerConnection } from '@/shared/index.js';
import { AppError, SIDE_CONVERSATION_BOUNDARY_PROMPT, SIDE_CONVERSATION_DEVELOPER_INSTRUCTIONS, SIDE_QUESTION_ANSWER_SEPARATOR } from '@/shared/index.js';

const SIDE_QUESTION_TURN_TIMEOUT_MS = 5 * 60_000;

/** The client facade leases its shared connection to this isolated, read-only ephemeral fork. */
export async function askCodexSideQuestionOnConnection(
    connection: CodexAppServerConnection,
    input: { threadId: string; cwd: string; model: string; question: string; signal: AbortSignal },
    onDelta: (text: string) => void,
  ): Promise<string> {
    const abortedError = () => new AppError('The side question was aborted.', {
      code: 'CODEX_SIDE_QUESTION_ABORTED',
      statusCode: 499,
    });

    if (input.signal.aborted) {
      throw abortedError();
    }

    const { call, onNotification, onExit } = connection;
    let forkId: string | undefined;
    let turnId: string | undefined;
    let removeRequests: (() => void) | undefined;
    const interrupt = () => { if (forkId && turnId) void call('turn/interrupt', { threadId: forkId, turnId }).catch(() => {}); };
    try {
      const configOverridesOff = async (): Promise<{
        mcpServers: Record<string, unknown>;
        apps: Record<string, unknown>;
      }> => {
        const configResult = await call('config/read', input.cwd ? { cwd: input.cwd } : {}) as {
          config?: { mcp_servers?: Record<string, unknown>; apps?: Record<string, unknown> };
        } | undefined;
        const mcpServerNames = Object.keys(configResult?.config?.mcp_servers ?? {});
        const appNames = Object.keys(configResult?.config?.apps ?? {});
        return {
          mcpServers: Object.fromEntries(mcpServerNames.map((name) => [name, { enabled: false }])),
          apps: Object.fromEntries(
            [...new Set([...appNames, '_default'])].map((name) => [name, { enabled: false }]),
          ),
        };
      };

      const pluginIdsOff = async (): Promise<string[]> => {
        try {
          const result = await call('plugin/list', {}) as {
            marketplaces?: Array<{ plugins?: Array<{ id?: unknown }> }>;
          } | undefined;
          const ids: string[] = [];
          for (const marketplace of result?.marketplaces ?? []) {
            for (const plugin of marketplace.plugins ?? []) {
              if (typeof plugin?.id === 'string') {
                ids.push(plugin.id);
              }
            }
          }
          return ids;
        } catch {
          return [];
        }
      };

      return await new Promise<string>((resolve, reject) => {
        let text = '';
        const streamedItemIds = new Set<string>();
        let currentItemId: string | null = null;
        const appendAgentText = (itemId: string | null, chunk: string) => {
          if (text && itemId !== null && currentItemId !== null && itemId !== currentItemId) {
            text += SIDE_QUESTION_ANSWER_SEPARATOR;
            onDelta(SIDE_QUESTION_ANSWER_SEPARATOR);
          }
          if (itemId !== null) {
            currentItemId = itemId;
          }
          text += chunk;
          onDelta(chunk);
        };
        let settled = false;
        let removeNotificationListener: (() => void) | null = null;
        let removeExitListener: (() => void) | null = null;

        const timer = setTimeout(() => {
          interrupt();
          settle(() => reject(new AppError(
            `Codex side question did not complete within ${SIDE_QUESTION_TURN_TIMEOUT_MS}ms.`,
            { code: 'CODEX_SIDE_QUESTION_TIMEOUT', statusCode: 504 },
          )));
        }, SIDE_QUESTION_TURN_TIMEOUT_MS);

        const onAbort = () => {
          interrupt();
          settle(() => reject(abortedError()));
        };
        input.signal.addEventListener('abort', onAbort);

        function settle(action: () => void) {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          input.signal.removeEventListener('abort', onAbort);
          removeNotificationListener?.();
          removeExitListener?.();
          action();
        }

        if (input.signal.aborted) {
          settle(() => reject(abortedError()));
          return;
        }

        let pluginIds: string[] = [];

        Promise.all([configOverridesOff(), pluginIdsOff()]).then(([{ mcpServers, apps }, ids]) => {
          pluginIds = ids;
          if (settled) {
            return;
          }
          return call('thread/fork', {
            threadId: input.threadId,
            ...(input.cwd ? { cwd: input.cwd } : {}),
            ...(input.model ? { model: input.model } : {}),
            ephemeral: true,
            deferGoalContinuation: true,
            sandbox: 'read-only',
            approvalPolicy: 'never',
            developerInstructions: SIDE_CONVERSATION_DEVELOPER_INSTRUCTIONS,
            excludeTurns: true,
            config: {
              mcp_servers: mcpServers,
              web_search: 'disabled',
              apps,
              features: { plugins: false, hooks: false },
            },
          });
        }).then((forkResult) => {
          const typedForkResult = forkResult as { thread?: { id?: unknown } } | undefined;
          const forkThreadId = typeof typedForkResult?.thread?.id === 'string' ? typedForkResult.thread.id : '';
          forkId = forkThreadId;
          if (settled) { if (forkId) void call('thread/unsubscribe', { threadId: forkId }).catch(() => {}); return; }
          removeRequests = connection.onRequest((id) => connection.reject(id, 'Interactive requests are unavailable in a side conversation.'), forkId);
          if (!forkThreadId) {
            settle(() => reject(new AppError('Codex reported a side-question fork without a thread id.', {
              code: 'FORK_FAILED',
              statusCode: 502,
            })));
            return;
          }

          removeExitListener = onExit((reason) => {
            settle(() => reject(new AppError(
              `Codex exited before the side-question turn finished (${reason}).`,
              { code: 'CODEX_SIDE_QUESTION_FAILED', statusCode: 502 },
            )));
          });

          removeNotificationListener = onNotification((method, params) => {
            const notificationParams = params as {
              threadId?: unknown;
              itemId?: unknown;
              delta?: unknown;
              item?: { type?: unknown; id?: unknown; text?: unknown };
              turn?: { status?: unknown; error?: { message?: unknown } };
            } | undefined;
            if (notificationParams?.threadId !== forkThreadId) {
              return;
            }

            if (method === 'turn/started') turnId = (notificationParams.turn as { id?: string } | undefined)?.id;

            if (method === 'item/agentMessage/delta') {
              const delta = typeof notificationParams.delta === 'string' ? notificationParams.delta : '';
              if (delta) {
                const itemId = typeof notificationParams.itemId === 'string' ? notificationParams.itemId : null;
                if (itemId !== null) {
                  streamedItemIds.add(itemId);
                }
                appendAgentText(itemId, delta);
              }
              return;
            }

            if (method === 'item/completed') {
              const item = notificationParams.item;
              if (
                item?.type === 'agentMessage'
                && typeof item.text === 'string' && item.text
                && !(typeof item.id === 'string' && streamedItemIds.has(item.id))
              ) {
                appendAgentText(typeof item.id === 'string' ? item.id : null, item.text);
              }
              return;
            }

            if (method === 'turn/completed') {
              const status = notificationParams.turn?.status;
              if (status === 'completed') {
                settle(() => resolve(text));
                return;
              }
              const message = typeof notificationParams.turn?.error?.message === 'string'
                ? notificationParams.turn.error.message
                : `Codex side-question turn ${String(status)}.`;
              settle(() => reject(new AppError(message, { code: 'CODEX_SIDE_QUESTION_FAILED', statusCode: 502 })));
            }
          });

          if (settled) {
            return;
          }

          call('turn/start', {
            threadId: forkThreadId,
            disabledPluginIds: pluginIds,
            input: [
              { type: 'text', text: SIDE_CONVERSATION_BOUNDARY_PROMPT, text_elements: [] },
              { type: 'text', text: input.question, text_elements: [] },
            ],
          }).then((result) => {
            turnId = (result as { turn?: { id?: string } })?.turn?.id ?? turnId;
            if (settled && input.signal.aborted) interrupt();
          }).catch((error) => {
            settle(() => reject(error));
          });
        }).catch((error) => {
          settle(() => reject(error));
        });
      });
    } finally {
      removeRequests?.();
      if (forkId) await call('thread/unsubscribe', { threadId: forkId }).catch(() => {});
    }
  }
