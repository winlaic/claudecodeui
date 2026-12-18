import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { notifyRunFailed, notifyRunStopped } from '@/modules/notifications/index.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { createCodexMainEvents } from '@/modules/providers/list/codex/codex-main-events.js';
import { attachCodexPermissions, codexPermissionGateway } from '@/modules/providers/list/codex/codex-main-permissions.js';
import { appendFilesInputTag, normalizeImageDescriptors } from '@/shared/image-attachments.js';
import type { AnyRecord, CodexAppServerConnection, ProviderRuntimeContext, ProviderRuntimeWriter, SideQuestionOutcome, SideQuestionRequest, SideQuestionSink } from '@/shared/types.js';
import { AppError, createCompleteMessage, createNormalizedMessage } from '@/shared/utils.js';

type ActiveRun = {
  connection: CodexAppServerConnection;
  threadId: string;
  turnId: string | null;
  controller: AbortController;
  submissions: Map<string, Promise<boolean>>;
};
const activeRuns = new Map<string, ActiveRun>();
// Abort is available during model resolution and the app-server handshake,
// before a connection can be registered for steering.
const runControllers = new Map<string, AbortController>();

function inputItems(command: string, options: AnyRecord, cwd: string): AnyRecord[] {
  const images = normalizeImageDescriptors(options.images);
  const text = appendFilesInputTag(command, options.files);
  return [
    { type: 'text', text: text.trim() || (images.length ? 'Please analyze the attached image(s).' : text), text_elements: [] },
    ...images.map((image) => ({ type: 'localImage', path: path.resolve(cwd, image.path) })),
  ];
}

async function queryCodex(command: string, options: AnyRecord, writer: ProviderRuntimeWriter, context: ProviderRuntimeContext): Promise<void> {
  const sessionId: string = options.sessionId || randomUUID();
  const providerSessionId = context.resolveProviderSessionId(options.sessionId);
  const cwd = options.cwd || options.projectPath || process.cwd();
  const bypass = options.permissionMode === 'bypassPermissions';
  const controller = new AbortController();
  runControllers.set(sessionId, controller);
  let threadId = providerSessionId;
  let errorSurfaced = false;
  let submissionAttempted = false;
  try {
    if (options.expectedThreadId && options.expectedThreadId !== providerSessionId) {
      throw new AppError('The questions no longer belong to this conversation thread.', { code: 'QUESTION_THREAD_CHANGED', statusCode: 409 });
    }
    const model = await context.resolveResumeModel(options.sessionId, options.model);
    const catalog = await context.getProviderModels();
    const allowedEfforts = catalog.OPTIONS.find((option) => option.value === model)?.effort?.values?.map((value) => value.value) ?? [];
    const effort = allowedEfforts.includes(options.effort) ? options.effort : undefined;
    await codexAppServer.withConnection(async (connection) => {
      const result = await connection.call(providerSessionId ? 'thread/resume' : 'thread/start', {
        ...(providerSessionId ? { threadId: providerSessionId } : {}), cwd, model,
        sandbox: bypass ? 'danger-full-access' : 'workspace-write',
        approvalPolicy: bypass || options.permissionMode === 'acceptEdits' ? 'never' : 'on-request',
        approvalsReviewer: 'user',
        ...(effort ? { config: { model_reasoning_effort: effort } } : {}),
      }) as AnyRecord;
      threadId = result.thread?.id;
      if (!threadId) throw new Error('Codex returned no thread ID.');
      if (providerSessionId && threadId !== providerSessionId) throw new AppError('Codex resumed a different thread.', { code: 'QUESTION_THREAD_CHANGED', statusCode: 409 });
      if (!providerSessionId) {
        writer.setSessionId?.(threadId);
        writer.send(createNormalizedMessage({ kind: 'session_created', provider: 'codex', sessionId, newSessionId: threadId }));
      }
      const run: ActiveRun = { connection, threadId, turnId: null, controller, submissions: new Map() };
      activeRuns.set(sessionId, run);
      const disposePermissions = attachCodexPermissions(connection, sessionId, threadId, writer);
      let acceptCalled = false;
      const announceTurn = (turnId: string) => {
        run.turnId = turnId;
        writer.send(createNormalizedMessage({ kind: 'status', provider: 'codex', sessionId, text: 'Working', threadId, turnId }));
        if (!acceptCalled) {
          acceptCalled = true;
          if (typeof options.onTurnAccepted === 'function') options.onTurnAccepted(turnId);
        }
      };
      let resolveTurn!: (turn: AnyRecord) => void;
      let rejectTurn!: (error: Error) => void;
      const completion = new Promise<AnyRecord>((resolve, reject) => { resolveTurn = resolve; rejectTurn = reject; });
      const events = createCodexMainEvents(sessionId, threadId, writer, context, rejectTurn);
      // A child exit may reject before turn/start returns. Attach the handler now.
      void completion.catch(() => {});
      const stopExit = connection.onExit((reason) => rejectTurn(new Error(reason)));
      const stopNotifications = connection.onNotification((method, raw) => {
        try {
          const params = raw as AnyRecord;
          if (params?.threadId !== threadId) return;
          if (method === 'turn/started') announceTurn(params.turn.id);
          if (method === 'turn/completed') {
            // Ignore stale completions from resumed history or another turn.
            if (run.turnId && run.turnId !== params.turn.id) return;
            run.turnId = null;
            resolveTurn(params.turn);
            return;
          }
          if (method === 'error') {
            if (params.willRetry) {
              writer.send(createNormalizedMessage({ kind: 'status', provider: 'codex', sessionId, text: 'retrying', content: params.error?.message || 'Retrying request' }));
              return;
            }
            errorSurfaced = true;
            writer.send(createNormalizedMessage({ kind: 'error', provider: 'codex', sessionId, content: params.error?.message || params.message || 'Codex error' }));
            return;
          }
          if ((method === 'item/started' || method === 'item/completed') && params.item?.type === 'userMessage' && typeof params.item.clientId === 'string') {
            run.submissions.set(params.item.clientId, Promise.resolve(true));
          }
          events.notification(method, params);
        } catch (error) {
          rejectTurn(error instanceof Error ? error : new Error(String(error)));
        }
      });
      try {
        controller.signal.throwIfAborted();
        if (typeof options.verifyQuestionHistory === 'function') options.verifyQuestionHistory(result.thread);
        const input = inputItems(command, options, cwd);
        submissionAttempted = true;
        const started = await connection.call('turn/start', { threadId, input,
          // A normal prompt needs the same receipt identity as steers and
          // question replies, including rollouts using legacy user events.
          clientUserMessageId: options.messageId || randomUUID(), ...(effort ? { effort } : {}),
        }) as AnyRecord;
        if (!acceptCalled) announceTurn(started.turn.id);
        const turn = await completion;
        if (turn.status === 'failed') throw new Error(turn.error?.message || 'Codex turn failed.');
        if (turn.status === 'interrupted') controller.abort();
        if (controller.signal.aborted) return;
      } finally {
        stopNotifications();
        stopExit();
        events.dispose();
        disposePermissions();
      }
    }, controller.signal);
    if (!controller.signal.aborted) {
      writer.send(createCompleteMessage({ provider: 'codex', sessionId, actualSessionId: threadId || sessionId, exitCode: 0 }));
      notifyRunStopped({ userId: writer.userId || null, provider: 'codex', sessionId: options.sessionId || threadId || null, sessionName: options.sessionSummary, stopReason: 'completed' });
    }
  } catch (error) {
    // Cancellation before dispatch is a definite non-delivery. After dispatch
    // the native receipt may still arrive, so keep the reservation intact.
    if (controller.signal.aborted && !submissionAttempted) {
      if (typeof options.onTurnRejected === 'function') options.onTurnRejected(error, false);
    }
    if (!controller.signal.aborted) {
      // Once an input may have been accepted, leave its durable reservation in
      // place. Reconcile by clientId before a caller attempts any other path.
      if (typeof options.onTurnRejected === 'function') options.onTurnRejected(error, submissionAttempted);
      if (!errorSurfaced) writer.send(createNormalizedMessage({ kind: 'error', provider: 'codex', sessionId, content: error instanceof Error ? error.message : String(error) }));
      writer.send(createCompleteMessage({ provider: 'codex', sessionId, exitCode: 1 }));
      notifyRunFailed({ userId: writer.userId || null, provider: 'codex', sessionId: options.sessionId || threadId || null, sessionName: options.sessionSummary, error });
    }
  } finally {
    const current = activeRuns.get(sessionId);
    if (current?.controller === controller) activeRuns.delete(sessionId);
    if (runControllers.get(sessionId) === controller) runControllers.delete(sessionId);
    if (controller.signal.aborted) notifyRunStopped({ userId: writer.userId || null, provider: 'codex', sessionId: options.sessionId || threadId || null, sessionName: options.sessionSummary, stopReason: 'aborted' });
  }
}

async function steerCodex(sessionId: string, command: string, options: AnyRecord): Promise<boolean> {
  const run = activeRuns.get(sessionId);
  if (!run) return false;
  if (options.expectedThreadId && options.expectedThreadId !== run.threadId) return false;
  const messageId = options.messageId;
  if (typeof messageId !== 'string' || !messageId) throw new Error('A stable message ID is required.');
  const existing = run.submissions.get(messageId);
  if (existing) return existing;
  if (!run.turnId || options.expectedTurnId !== run.turnId) return false;
  const expectedTurnId = run.turnId;
  // A question from an earlier turn can outlive a same-thread rewind.
  // Validate on the active connection before dispatch. A read failure here
  // is a definite non-delivery, never an ambiguous steer receipt.
  if (typeof options.verifyQuestionHistory === 'function') {
    const snapshot = await run.connection.call('thread/read', { threadId: run.threadId, includeTurns: true }) as AnyRecord;
    options.verifyQuestionHistory(snapshot?.thread);
    if (activeRuns.get(sessionId) !== run || run.turnId !== expectedTurnId) return false;
    const concurrent = run.submissions.get(messageId);
    if (concurrent) return concurrent;
  }
  // The first RPC await yields before native receipt notifications can run.
  let submitted!: Promise<boolean>;
  submitted = (async () => {
    try {
      const result = await run.connection.call('turn/steer', { threadId: run.threadId, expectedTurnId,
        clientUserMessageId: messageId, input: inputItems(command, options, options.cwd || process.cwd()),
      }) as AnyRecord;
      return result.turnId === expectedTurnId;
    } catch (error) {
      const confirmed = run.submissions.get(messageId);
      if (confirmed && confirmed !== submitted) return confirmed;
      if (error instanceof AppError && error.code === 'CODEX_APP_SERVER_ERROR') {
        // Native RPC rejection proves this input was not accepted. Select a
        // different path only from structured thread state, never error text.
        try {
          const result = await run.connection.call('thread/read', { threadId: run.threadId, includeTurns: true }) as AnyRecord;
          const activeTurn = result.thread?.turns?.find((turn: AnyRecord) => turn.status === 'inProgress');
          if (result.thread?.status?.type === 'idle') { run.turnId = null; return false; }
          if (activeTurn && activeTurn.id !== expectedTurnId) { run.turnId = activeTurn.id; return false; }
        } catch { /* Preserve the definitive RPC failure if state cannot be read. */ }
        throw error;
      }
      try {
        const result = await run.connection.call('thread/read', { threadId: run.threadId, includeTurns: true }) as AnyRecord;
        if (result.thread?.turns?.some((turn: AnyRecord) => turn.items?.some((item: AnyRecord) => item.clientId === messageId))) return true;
      } catch { /* Failure to read is uncertainty, never permission to resend. */ }
      throw new AppError('Submission status is unknown. Reconnect to reconcile before sending again.', { code: 'STEER_UNKNOWN', statusCode: 409 });
    }
  })();
  run.submissions.set(messageId, submitted);
  return submitted;
}

async function askCodexSideQuestion(request: SideQuestionRequest, sink: SideQuestionSink, _context: ProviderRuntimeContext): Promise<SideQuestionOutcome> {
  if (!request.providerSessionId) return { status: 'error', error: 'This Codex session has no provider thread to ask a side question on yet.', answer: '' };
  let answer = '';
  try {
    const text = await codexAppServer.askSideQuestion({ threadId: request.providerSessionId, cwd: request.projectPath || '', model: request.model || '', question: request.question, signal: request.signal }, (delta) => { answer += delta; sink.delta(delta); });
    return { status: 'done', answer: text };
  } catch (error) { return { status: 'error', error: error instanceof Error ? error.message : String(error), answer }; }
}

/** CodexProvider runs main turns on one bidirectional app-server connection; independent side questions retain their read-only fork. */
export const codexRuntime = {
  run: queryCodex,
  steer: steerCodex,
  getActiveTurnId(sessionId: string): string | null { return activeRuns.get(sessionId)?.turnId ?? null; },
  abort(sessionId: string): boolean {
    const controller = runControllers.get(sessionId);
    if (!controller) return false;
    controller.abort();
    return true;
  },
  permissions: codexPermissionGateway,
  askSideQuestion: askCodexSideQuestion,
};
