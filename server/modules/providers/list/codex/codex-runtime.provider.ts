import { randomUUID } from 'node:crypto';

import { codexSessionMetadata } from '@/modules/providers/list/codex/codex-session-metadata.provider.js';
import { readCodexComposerSettings } from '@/modules/providers/list/codex/codex-composer-settings.js';
import { CodexInputCodec } from '@/modules/providers/list/codex/codex-input.codec.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import { submitCodexNativeTurn } from '@/modules/providers/list/codex/codex-turn-submission.provider.js';
import { CodexInputReceiptsReader } from '@/modules/providers/list/codex/codex-input-receipts.reader.js';
import { notifyRunFailed, notifyRunStopped } from '@/modules/notifications/index.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { codexThreadObserver } from '@/modules/providers/list/codex/codex-thread-observer.service.js';
import { codexSessionActivities } from '@/modules/providers/list/codex/codex-session-activities.provider.js';
import { codexPermissionGateway } from '@/modules/providers/list/codex/codex-main-permissions.js';
import type { AnyRecord, CodexAppServerConnection, ProviderNativeRunRequest, ProviderRuntimeContext, ProviderRuntimeWriter, SideQuestionOutcome, SideQuestionRequest, SideQuestionSink } from '@/shared/index.js';
import { AppError, createCompleteMessage, createNormalizedMessage } from '@/shared/index.js';

import type { ThreadResumeResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadResumeResponse.js';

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

const inputs = new CodexInputCodec();

async function executeCodexRun(command: string, options: AnyRecord, writer: ProviderRuntimeWriter, context: ProviderRuntimeContext, request?: ProviderNativeRunRequest): Promise<void> {
  const sessionId: string = options.sessionId || randomUUID();
  const providerSessionId = context.resolveProviderSessionId(options.sessionId);
  const cwd = options.cwd || options.projectPath || process.cwd();
  const bypass = options.permissionMode === 'bypassPermissions';
  const controller = new AbortController();
  runControllers.set(sessionId, controller);
  let threadId = providerSessionId;
  let acceptedTurnId: string | undefined;
  let errorSurfaced = false;
  let submissionAttempted = false;
  try {
    const composerSettings = !providerSessionId ? readCodexComposerSettings(options.nativeSessionSettings) : undefined;
    if (options.expectedThreadId && options.expectedThreadId !== providerSessionId) {
      throw new AppError('The questions no longer belong to this conversation thread.', { code: 'QUESTION_THREAD_CHANGED', statusCode: 409 });
    }
    const model = await context.resolveResumeModel(options.sessionId, options.model);
    const catalog = await context.getProviderModels();
    const allowedEfforts = catalog.OPTIONS.find((option) => option.value === model)?.effort?.values?.map((value) => value.value) ?? [];
    const effort = allowedEfforts.includes(options.effort) ? options.effort : undefined;
    await codexAppServer.withConnection(async (connection) => {
      const rpc = new CodexProtocolClient(connection);
      codexSessionMetadata.observe(connection);
      if (providerSessionId) codexThreadObserver.bind(connection, sessionId, providerSessionId, context.nativeEventWriter ?? writer, context);
      const result = await connection.call(providerSessionId ? 'thread/resume' : 'thread/start', {
        ...(providerSessionId ? { threadId: providerSessionId, excludeTurns: true } : { historyMode: 'paginated' }),
        ...(!request || !providerSessionId ? { cwd, ...(context.applyModelSelection !== false || !providerSessionId ? { model } : {}) } : {}),
        ...((!request || !providerSessionId) && !(!providerSessionId && options.nativeStartupSettings?.permissions) && (!providerSessionId || context.applyPermissionMode !== false) ? {
          sandbox: bypass ? 'danger-full-access' : 'workspace-write',
          approvalPolicy: bypass || options.permissionMode === 'acceptEdits' ? 'never' : 'on-request', approvalsReviewer: 'user',
        } : {}),
        ...((!request || !providerSessionId) && effort && (!providerSessionId || context.applyEffortSelection !== false) ? { config: { model_reasoning_effort: effort } } : {}),
        ...(!providerSessionId && options.nativeStartupSettings ? { model: options.nativeStartupSettings.model ?? model,
          modelProvider: options.nativeStartupSettings.modelProvider, permissions: options.nativeStartupSettings.permissions,
          approvalPolicy: options.nativeStartupSettings.approvalPolicy, serviceTier: options.nativeStartupSettings.serviceTier,
          ...(options.nativeStartupSettings.effort ? { config: { model_reasoning_effort: options.nativeStartupSettings.effort } } : {}),
        } : {}),
        ...(composerSettings?.approvalPolicy ? { approvalPolicy: composerSettings.approvalPolicy } : {}),
        ...(composerSettings?.serviceTier !== undefined ? { serviceTier: composerSettings.serviceTier } : {}),
      }) as AnyRecord;
      if (providerSessionId) codexSessionMetadata.rememberResume(connection, result as ThreadResumeResponse);
      context.nativeEventWriter?.send({ kind: 'session_metadata', sessionId });
      threadId = result.thread?.id;
      if (!threadId) throw new Error('Codex returned no thread ID.');
      if (providerSessionId && threadId !== providerSessionId) throw new AppError('Codex resumed a different thread.', { code: 'QUESTION_THREAD_CHANGED', statusCode: 409 });
      if (!providerSessionId) {
        writer.setSessionId?.(threadId);
        writer.send(createNormalizedMessage({ kind: 'session_created', provider: 'codex', sessionId, newSessionId: threadId }));
      }
      const run: ActiveRun = { connection, threadId, turnId: null, controller, submissions: new Map() };
      activeRuns.set(sessionId, run);
      codexThreadObserver.bind(connection, sessionId, threadId, context.nativeEventWriter ?? writer, context);
      let acceptCalled = false;
      let completed = false;
      const announceTurn = (turnId: string, accepted = false) => {
        acceptedTurnId = turnId;
        if (!completed) {
          run.turnId = turnId;
          writer.send(createNormalizedMessage({ kind: 'status', provider: 'codex', sessionId, text: 'Working', threadId, turnId }));
        }
        if (accepted && !acceptCalled) {
          acceptCalled = true;
          if (typeof options.onTurnAccepted === 'function') options.onTurnAccepted(turnId);
        }
      };
      let resolveTurn!: (turn: AnyRecord) => void;
      let rejectTurn!: (error: Error) => void;
      const completion = new Promise<AnyRecord>((resolve, reject) => { resolveTurn = resolve; rejectTurn = reject; });
      // A child exit may reject before turn/start returns. Attach the handler now.
      void completion.catch(() => {});
      const stopExit = connection.onExit((reason) => rejectTurn(new Error(reason)));
      const stopNotifications = connection.onNotification((method, raw) => {
        try {
          const params = raw as AnyRecord;
          if (params?.threadId !== threadId) return;
          if (method === 'turn/completed') {
            // Ignore stale completions from resumed history or another turn.
            if (!acceptedTurnId || acceptedTurnId !== params.turn.id) return;
            completed = true;
            run.turnId = null;
            resolveTurn(params.turn);
            return;
          }
          if ((method === 'item/started' || method === 'item/completed') && params.item?.type === 'userMessage' && typeof params.item.clientId === 'string') {
            run.submissions.set(params.item.clientId, Promise.resolve(true));
            if (params.item.clientId === options.messageId && typeof options.onUserInputAccepted === 'function') options.onUserInputAccepted();
          }
        } catch (error) {
          rejectTurn(error instanceof Error ? error : new Error(String(error)));
        }
      });
      try {
        if (controller.signal.aborted) return;
        submissionAttempted = true;
        const onSubmitted = typeof options.onInputSubmitted === 'function' ? options.onInputSubmitted : undefined;
        const started = request ? { turn: { id: await submitCodexNativeTurn(connection, threadId!, request, options, controller.signal) } }
          : await rpc.call('turn/start', { threadId, input: inputs.encode(command, options, cwd),
          // A normal prompt needs the same receipt identity as steers and
          // question replies, including rollouts using legacy user events.
          clientUserMessageId: options.messageId || randomUUID(), ...(effort && context.applyEffortSelection !== false ? { effort } : {}),
          // A new thread has no settings endpoint yet. Its first turn installs the selected native mode for later turns as well.
          ...(composerSettings?.mode ? { collaborationMode: { mode: composerSettings.mode, settings: {
            model: result.model ?? model, reasoning_effort: effort ?? result.reasoningEffort ?? null, developer_instructions: null,
          } } } : {}),
        }, onSubmitted);
        const observedCompletion = codexThreadObserver.completed(connection, threadId, started.turn.id);
        if (observedCompletion) completed = true;
        if (!acceptCalled) announceTurn(started.turn.id, true);
        if (observedCompletion) resolveTurn(observedCompletion);
        if (controller.signal.aborted) await connection.call('turn/interrupt', { threadId, turnId: started.turn.id });
        const turn = await completion;
        if (turn.status === 'failed') {
          errorSurfaced = codexThreadObserver.errorReported(connection, threadId, started.turn.id);
          throw new Error(turn.error?.message || 'Codex turn failed.');
        }
        if (turn.status === 'interrupted') controller.abort();
        if (controller.signal.aborted) return;
      } finally {
        stopNotifications();
        stopExit();
      }
    }, controller.signal);
    if (!controller.signal.aborted) {
      writer.send({ ...createCompleteMessage({ provider: 'codex', sessionId, actualSessionId: threadId || sessionId, exitCode: 0 }), turnId: acceptedTurnId });
      notifyRunStopped({ userId: writer.userId || null, provider: 'codex', sessionId: options.sessionId || threadId || null, sessionName: options.sessionSummary, stopReason: 'completed' });
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      // Once an input may have been accepted, leave its durable reservation in
      // place. Reconcile by clientId before a caller attempts any other path.
      if (typeof options.onTurnRejected === 'function') options.onTurnRejected(error, submissionAttempted);
      if (!errorSurfaced) writer.send(createNormalizedMessage({ kind: 'error', provider: 'codex', sessionId, content: error instanceof Error ? error.message : String(error) }));
      writer.send({ ...createCompleteMessage({ provider: 'codex', sessionId, exitCode: 1 }), turnId: acceptedTurnId });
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
  const observed = codexThreadObserver.active(sessionId);
  const foreground = activeRuns.get(sessionId);
  const run = observed && observed.turnId !== foreground?.turnId ? observed : foreground ?? observed;
  if (!run) return false;
  if (options.expectedThreadId && options.expectedThreadId !== run.threadId) return false;
  const messageId = options.messageId;
  if (typeof messageId !== 'string' || !messageId) throw new Error('A stable message ID is required.');
  const existing = run.submissions.get(messageId);
  if (existing) return existing;
  if (!run.turnId || options.expectedTurnId !== run.turnId) return false;
  const expectedTurnId = run.turnId;
  // The first RPC await yields before native receipt notifications can run.
  let submitted!: Promise<boolean>;
  submitted = (async () => {
    try {
      const result = await run.connection.call('turn/steer', { threadId: run.threadId, expectedTurnId,
        clientUserMessageId: messageId, input: inputs.encode(command, options, options.cwd || process.cwd()),
      }) as AnyRecord;
      return result.turnId === expectedTurnId;
    } catch (error) {
      const confirmed = run.submissions.get(messageId);
      if (confirmed && confirmed !== submitted) return confirmed;
      if (error instanceof AppError && error.code === 'CODEX_APP_SERVER_ERROR') {
        // Verify the receipt before deciding that a native rejection permits an idle send.
        try {
          const rpc = new CodexProtocolClient(run.connection);
          if (await new CodexInputReceiptsReader(rpc).hasInput(run.threadId, messageId, expectedTurnId)) return true;
          const result = await rpc.call('thread/read', { threadId: run.threadId });
          const activeTurn = (await rpc.call('thread/turns/list', { threadId: run.threadId, sortDirection: 'desc', limit: 1, itemsView: 'notLoaded' })).data.find((turn) => turn.status === 'inProgress');
          if (result.thread?.status?.type === 'idle') { run.turnId = null; return false; }
          if (activeTurn && activeTurn.id !== expectedTurnId) { run.turnId = activeTurn.id; return false; }
        } catch { /* Preserve the definitive RPC failure if state cannot be read. */ }
        throw error;
      }
      try {
        if (await new CodexInputReceiptsReader(new CodexProtocolClient(run.connection)).hasInput(run.threadId, messageId, expectedTurnId)) return true;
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
  run: (command: string, options: AnyRecord, writer: ProviderRuntimeWriter, context: ProviderRuntimeContext) => executeCodexRun(command, options, writer, context),
  runSessionOperation: (request: ProviderNativeRunRequest, options: AnyRecord, writer: ProviderRuntimeWriter, context: ProviderRuntimeContext) => executeCodexRun('', options, writer, context, request),
  async observeSession(options: AnyRecord, writer: ProviderRuntimeWriter, context: ProviderRuntimeContext): Promise<void> {
    const threadId = context.resolveProviderSessionId(options.sessionId);
    if (threadId) await codexAppServer.withConnection(async (connection) => { codexThreadObserver.bind(connection, options.sessionId, threadId, writer, context); });
  },
  steer: steerCodex,
  getActiveTurnId(sessionId: string): string | null { return codexThreadObserver.active(sessionId)?.turnId ?? activeRuns.get(sessionId)?.turnId ?? null; },
  listBackgroundWork: () => codexThreadObserver.backgroundWork(),
  async stopBackgroundTask(sessionId: string, taskId: string): Promise<boolean> {
    const current = codexThreadObserver.reference(sessionId);
    if (!current) return false;
    return codexSessionActivities.stop(current, taskId);
  },
  async abort(sessionId: string): Promise<boolean> {
    const controller = runControllers.get(sessionId);
    const run = activeRuns.get(sessionId);
    const observed = codexThreadObserver.active(sessionId);
    if (observed && observed.turnId !== run?.turnId) {
      await observed.connection.call('turn/interrupt', { threadId: observed.threadId, turnId: observed.turnId });
      return true;
    }
    if (!controller) return false;
    if (run?.turnId) await run.connection.call('turn/interrupt', { threadId: run.threadId, turnId: run.turnId });
    controller.abort();
    return true;
  },
  permissions: codexPermissionGateway,
  askSideQuestion: askCodexSideQuestion,
};
