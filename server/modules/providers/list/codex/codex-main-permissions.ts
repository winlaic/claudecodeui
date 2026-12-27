import { randomUUID } from 'node:crypto';

import { createNotificationEvent, notifyUserIfEnabled, notificationHistoryService } from '@/modules/notifications/index.js';

import type { AnyRecord, CodexAppServerConnection, ProviderPermissionDecision, ProviderRuntimeWriter } from '@/shared/index.js';
import { createNormalizedMessage } from '@/shared/index.js';

const pending = new Map<string, { connection: CodexAppServerConnection; sessionId: string; threadId: string; rpcId: string | number; prompt: AnyRecord; resolve(decision: ProviderPermissionDecision, canceled?: boolean): void }>();

/** Main runtime exposes native approval and blocking question RPCs through the existing permission UI; side questions never register this handler. */
export function attachCodexPermissions(connection: CodexAppServerConnection, sessionId: string, threadId: string, writer: ProviderRuntimeWriter, history?: { sourceVersion: (turnId: string) => number | undefined; currentVersion: () => number | undefined }): () => void {
  const unsubscribe = connection.onRequest((rpcId, method, raw) => {
    const params = raw && typeof raw === 'object' ? raw as AnyRecord : {};
    if (params.threadId && params.threadId !== threadId) {
      return;
    }
    const sourceVersion = history?.sourceVersion(params.turnId);
    if (history && (sourceVersion === undefined || sourceVersion !== history.currentVersion())) {
      connection.reject(rpcId, 'The request no longer belongs to the current conversation history.');
      writer.send({ kind: 'history_refresh_required', sessionId }); return;
    }
    const isQuestion = method === 'item/tool/requestUserInput';
    const isPermissions = method === 'item/permissions/requestApproval';
    const isApproval = method === 'item/commandExecution/requestApproval' || method === 'item/fileChange/requestApproval';
    const isElicitation = method === 'mcpServer/elicitation/request';
    if (isQuestion && !params.questions?.length) {
      connection.respond(rpcId, { answers: {} });
      return;
    }
    if (!isQuestion && !isPermissions && !isApproval && !isElicitation) {
      connection.reject(rpcId, `CloudCLI does not support ${method}.`);
      return;
    }
    const requestId = randomUUID();
    notifyUserIfEnabled({ userId: writer.userId, event: createNotificationEvent({ provider: 'codex', sessionId, kind: 'action_required', code: 'permission.required', dedupeKey: `permission:${sessionId}:${requestId}`, requiresUserAction: true }) });
    const questions = isQuestion ? (params.questions ?? []).map((question: AnyRecord) => ({
      question: question.question, header: question.header, options: question.options ?? [], custom: !question.options?.length || question.isOther !== false,
    })) : undefined;
    const prompt = createNormalizedMessage({ kind: 'permission_request', sessionId, historyVersion: sourceVersion, threadId, turnId: params.turnId, provider: 'codex', requestId,
      toolName: isQuestion ? 'AskUserQuestion' : isElicitation ? 'McpElicitation' : isPermissions ? 'RequestPermissions' : method.includes('fileChange') ? 'Edit' : 'Bash',
      input: isQuestion ? { questions } : isElicitation ? params : { command: params.command, ...params },
      context: { ...params, ...(isQuestion ? { answerFormat: 'codex-rpc' } : {}), rememberable: false }, reason: params.reason || (isPermissions ? JSON.stringify(params.permissions) : undefined),
    });
    pending.set(requestId, { connection, sessionId, threadId, rpcId, prompt, resolve(decision, canceled = false) {
      if (history && sourceVersion !== history.currentVersion()) { decision = { allow: false }; canceled = true; }
      let result: unknown;
      if (isQuestion) {
        const input = decision.updatedInput as AnyRecord | undefined;
        result = { answers: Object.fromEntries((params.questions ?? []).map((question: AnyRecord, index: number) => [question.id, { answers: decision.allow ? (input?.answers?.[index] ?? []) : [] }])) };
      } else if (isPermissions) {
        // Grant exactly the requested profile only after an explicit user decision.
        result = { permissions: decision.allow ? params.permissions : {}, scope: 'turn' };
      } else if (isElicitation) {
        result = { action: decision.allow ? 'accept' : 'decline', content: decision.allow ? decision.updatedInput ?? null : null };
      } else result = { decision: decision.allow ? 'accept' : 'decline' };
      connection.respond(rpcId, result);
      notificationHistoryService.resolve(`permission:${sessionId}:${requestId}`);
      writer.send(createNormalizedMessage({ kind: canceled ? 'permission_cancelled' : 'permission_resolved', sessionId, provider: 'codex', requestId }));
    } });
    writer.send(prompt);
  }, threadId);
  const stopResolutions = connection.onNotification((method, raw) => {
    const params = raw as AnyRecord;
    if (method !== 'serverRequest/resolved' || params?.threadId !== threadId) return;
    for (const [requestId, entry] of pending) {
      if (entry.connection === connection && entry.sessionId === sessionId && entry.threadId === threadId && entry.rpcId === params.requestId) {
        pending.delete(requestId);
        notificationHistoryService.resolve(`permission:${sessionId}:${requestId}`);
        writer.send(createNormalizedMessage({ kind: 'permission_cancelled', sessionId, provider: 'codex', requestId }));
      }
    }
  });
  return () => {
    unsubscribe();
    stopResolutions();
    for (const [requestId, entry] of pending) {
      if (entry.connection === connection && entry.sessionId === sessionId && entry.threadId === threadId) {
        pending.delete(requestId);
        entry.resolve({ allow: false }, true);
      }
    }
  };
}

/** ProviderRuntimeService uses this gateway to replay outstanding native requests and resolve their original RPC IDs. */
export const codexPermissionGateway = {
  listPending(sessionId: string): unknown[] { return [...pending.values()].filter((entry) => entry.sessionId === sessionId).map((entry) => entry.prompt); },
  resolve(requestId: string, decision: ProviderPermissionDecision): void {
    const entry = pending.get(requestId);
    if (!entry) return;
    pending.delete(requestId);
    entry.resolve(decision);
  },
};
