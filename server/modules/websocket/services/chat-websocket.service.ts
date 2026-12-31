import path from 'node:path';

import type { WebSocket } from 'ws';

import { sessionsDb, sessionStateDb } from '@/modules/database/index.js';
import {
  MAX_CONCURRENT_SIDE_QUESTIONS_PER_SESSION,
  providerCapabilitiesService,
  providerModelsService,
  sessionsService,
  sideQuestionsService,
  asyncQuestionsService,
  sessionExecutionService,
  sessionHistoryOperationsService,
  sessionTitleService,
  verifySessionInput,
} from '@/modules/providers/index.js';
import { chatRunRegistry } from '@/modules/websocket/services/chat-run-registry.service.js';
import { connectedClients, WS_OPEN_STATE } from '@/modules/websocket/services/websocket-state.service.js';
import {
  getGlobalImageAssetsDir,
  isImageAttachmentDescriptor,
  normalizeAttachmentDescriptors,
  type ChatAttachmentDescriptor,
} from '@/shared/image-attachments.js';
import type { AnyRecord, AuthenticatedWebSocketRequest, LLMProvider, ProviderPermissionDecision, ProviderRuntimeWriter, SideQuestion, SideQuestionEvent, ProviderRuntimeGateway, SessionExecutionLease, ChatTurnDispatchResult, ProviderSubmissionReceipt } from '@/shared/index.js';
import { isClientMessageId, parseIncomingJsonObject, SIDE_QUESTION_ID_PATTERN,AppError } from '@/shared/index.js';
import { answerAsyncQuestions } from '@/modules/websocket/services/async-question-answer.service.js';
import { createChatInputDeliveryCoordinator, submitChatInputTurn } from '@/modules/websocket/services/chat-input-delivery.service.js';
import { createChatInputReceipt } from '@/modules/websocket/services/chat-input-receipt.service.js';

const inputCoordinators = new WeakMap<ProviderRuntimeGateway, ReturnType<typeof createChatInputDeliveryCoordinator>>();

/**
 * Trust boundary for client-supplied image attachments: chat.send options come
 * straight from the browser, and the provider runtimes read the referenced
 * files off disk (Claude base64-encodes them into the prompt). Only images
 * that live directly inside the global upload store (`~/.cloudcli/assets`,
 * where POST /api/assets/images puts them) are allowed through — anything
 * else (absolute paths elsewhere, traversal, subdirectories) is dropped.
 *
 * Exported for tests; `assetsRootOverride` exists only for them.
 */
export function filterAttachmentsToUploadStore(
  attachments: unknown,
  assetsRootOverride?: string,
): ChatAttachmentDescriptor[] {
  const assetsRoot = path.resolve(assetsRootOverride ?? getGlobalImageAssetsDir());

  return normalizeAttachmentDescriptors(attachments).filter((descriptor) => {
    // Relative paths are anchored in the store; absolute ones must already be in it.
    const resolved = path.resolve(assetsRoot, descriptor.path);
    const relative = path.relative(assetsRoot, resolved);
    const isDirectChild =
      relative.length > 0 &&
      !relative.startsWith('..') &&
      !path.isAbsolute(relative) &&
      !relative.includes(path.sep) &&
      !relative.includes('/');

    if (!isDirectChild) {
      console.warn(`[Chat] Dropping attachment outside the upload store: ${descriptor.path}`);
    }
    return isDirectChild;
  });
}

/** Backward-compatible image filter consumed by existing websocket tests. */
export function filterImagesToUploadStore(
  images: unknown,
  assetsRootOverride?: string,
): ChatAttachmentDescriptor[] {
  return filterAttachmentsToUploadStore(images, assetsRootOverride);
}

export type { ProviderRuntimeGateway } from '@/shared/index.js';

type ChatWebSocketDependencies = {
  /** Central dispatcher for every provider SDK/CLI runtime. */
  runtime: ProviderRuntimeGateway;
};

/**
 * Extracts the authenticated request user id in the formats currently produced
 * by platform and OSS auth code paths.
 */
function readRequestUserId(
  request: AuthenticatedWebSocketRequest | undefined
): string | number | null {
  const user = request?.user;
  if (!user) {
    return null;
  }

  if (typeof user.id === 'string' || typeof user.id === 'number') {
    return user.id;
  }

  if (typeof user.userId === 'string' || typeof user.userId === 'number') {
    return user.userId;
  }

  return null;
}

function sendJson(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WS_OPEN_STATE) {
    ws.send(JSON.stringify(payload));
  }
}

/**
 * Reports a protocol-level failure to the requesting client.
 *
 * Protocol errors deliberately use their own `kind` (instead of the provider
 * `error` message kind) so the frontend can distinguish "your request was
 * invalid" from "the model run produced an error" without inspecting text.
 */
function sendProtocolError(
  ws: WebSocket,
  code: string,
  error: string,
  sessionId?: string,
  extra: AnyRecord = {}
): void {
  sendJson(ws, {
    kind: 'protocol_error',
    code,
    error,
    sessionId: sessionId ?? null,
    timestamp: new Date().toISOString(),
    ...extra,
  });
}

function readRequiredSessionId(data: AnyRecord): string | null {
  const sessionId = typeof data.sessionId === 'string' ? data.sessionId.trim() : '';
  return sessionId.length > 0 ? sessionId : null;
}

/**
 * Handles `chat.send`: resolves the session row (provider, project path, and
 * provider-native id all come from the database — never from the client),
 * registers the run, and dispatches to the provider runtime.
 */
async function handleChatSend(
  ws: WebSocket,
  userId: string | number | null,
  data: AnyRecord,
  dependencies: ChatWebSocketDependencies
): Promise<void> {
  const resolved = resolveSendTarget(ws, data, dependencies, 'chat.send');
  if (!resolved) {
    return;
  }
  await dispatchRun(ws, userId, resolved.sessionId, resolved.session, data, dependencies);
}

/** Explicit receipt lookups cannot become an empty prompt when an older server receives the frame. */
async function handleChatInputReceipt(ws: WebSocket, data: AnyRecord, dependencies: ChatWebSocketDependencies): Promise<void> {
  const resolved = resolveSendTarget(ws, data, dependencies, 'chat.reconcile-input');
  if (!resolved) return;
  const messageId = data.options?.messageId;
  if (!isClientMessageId(messageId)) {
    sendProtocolError(ws, 'INVALID_MESSAGE_ID', 'Receipt lookup requires the original message ID.', resolved.sessionId);
    return;
  }
  let delivered = false;
  let error = 'The original input has not been confirmed. It has not been sent again.';
  try { delivered = await dependencies.runtime.hasInput?.(resolved.provider, resolved.sessionId, messageId, resolved.session.provider_session_id) === true; }
  catch (failure) { error = failure instanceof Error ? failure.message : String(failure); }
  sendJson(ws, { kind: 'chat_input_outcome', sessionId: resolved.sessionId, messageId,
    outcome: delivered ? 'delivered' : 'unknown', ...(delivered ? {} : { error }), timestamp: new Date().toISOString() });
}

type ResolvedSendTarget = {
  sessionId: string;
  session: NonNullable<ReturnType<typeof sessionsDb.getSessionById>>;
  provider: LLMProvider;
};

function inputRefusalContext(data: AnyRecord): AnyRecord {
  const messageId = data.options?.messageId ?? data.messageId;
  return isClientMessageId(messageId) ? { messageId, inputOutcome: 'refused',
    isProcessing: chatRunRegistry.isProcessing(readRequiredSessionId(data) ?? '') } : {};
}

/**
 * Shared front half of `chat.send` and `chat.edit-send`: the session row and
 * provider come from the database, never from the client.
 */
function resolveSendTarget(
  ws: WebSocket,
  data: AnyRecord,
  dependencies: ChatWebSocketDependencies,
  frameName: string,
): ResolvedSendTarget | null {
  const sessionId = readRequiredSessionId(data);
  if (!sessionId) {
    sendProtocolError(ws, 'SESSION_ID_REQUIRED', `${frameName} requires a sessionId.`, undefined, inputRefusalContext(data));
    return null;
  }

  const session = sessionsDb.getSessionById(sessionId);
  if (!session) {
    sendProtocolError(
      ws,
      'SESSION_NOT_FOUND',
      `Session "${sessionId}" was not found. Create it via POST /api/providers/sessions first.`,
      sessionId, inputRefusalContext(data)
    );
    return null;
  }

  const provider = session.provider as LLMProvider;
  if (!dependencies.runtime.hasRuntime(provider)) {
    sendProtocolError(ws, 'UNSUPPORTED_PROVIDER', `Provider "${provider}" is not available.`, sessionId, inputRefusalContext(data));
    return null;
  }

  return { sessionId, session, provider };
}

/**
 * The attachments a send names, from any of the option keys clients use,
 * narrowed to files in the upload store and with duplicates dropped.
 */
function readVerifiedAttachments(clientOptions: AnyRecord): ChatAttachmentDescriptor[] {
  const attachmentCandidates = [
    ...normalizeAttachmentDescriptors(clientOptions.images),
    ...normalizeAttachmentDescriptors(clientOptions.files),
    ...normalizeAttachmentDescriptors(clientOptions.attachments),
  ];
  const verifiedAttachments = filterAttachmentsToUploadStore(attachmentCandidates);
  return verifiedAttachments.filter(
    (descriptor, index, all) => all.findIndex((candidate) => candidate.path === descriptor.path) === index,
  );
}

/**
 * Registers the run and hands the turn to the provider runtime.
 *
 * `extraRuntimeOptions` is how an edited message asks the provider to resume
 * partway instead of continuing from the tip; a normal send passes nothing.
 */
async function dispatchRun(
  ws: WebSocket | null,
  userId: string | number | null,
  sessionId: string,
  session: NonNullable<ReturnType<typeof sessionsDb.getSessionById>>,
  data: AnyRecord,
  dependencies: ChatWebSocketDependencies,
  extraRuntimeOptions: AnyRecord = {},
  beforeRun?: (run: NonNullable<ReturnType<typeof chatRunRegistry.startRun>>, lease: SessionExecutionLease, runtimeOptions: AnyRecord) => void | Promise<void>,
  afterRun?: (failure: string | null) => void | Promise<void>,
): Promise<ChatTurnDispatchResult> {
  const provider = session.provider as LLMProvider;

  let lease: SessionExecutionLease;
  try { lease = sessionExecutionService.acquire(sessionId, 'run'); }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (ws) sendProtocolError(ws, error instanceof AppError ? error.code : 'SESSION_BUSY', message, sessionId, { operationId: data.operationId, ...inputRefusalContext(data) });
    return { started: false, error: message, deferred: true, errorCode: error instanceof AppError ? error.code : 'RUN_FAILED' };
  }

  const run = chatRunRegistry.startRun({
    appSessionId: sessionId,
    provider,
    providerSessionId: session.provider_session_id,
    connection: ws,
    userId,
    onStopConfirmed: () => lease.release(),
  });

  if (!run) {
    lease.release();
    if (ws) {
      sendProtocolError(
        ws,
        'RUN_IN_PROGRESS',
        `Session "${sessionId}" already has a run in progress.`,
        sessionId, inputRefusalContext(data)
      );
    }
    return { started: false, error: 'A run is already in progress for this session.', deferred: true };
  }

  const clientOptions = (data.options ?? {}) as AnyRecord;
  const receipt = isClientMessageId(clientOptions.messageId)
    ? createChatInputReceipt(sessionId, clientOptions.messageId, run.writer) : null;
  const command = typeof data.content === 'string' ? data.content : '';

  const uniqueAttachments = readVerifiedAttachments(clientOptions);

  // The provider runtimes receive the stable app session id. When their
  // CLI/SDK needs the provider-native id for resume, they resolve it from the
  // session row themselves (sessionsService.resolveProviderSessionId).
  // Brand-new sessions have no provider id yet, so the runtime starts fresh
  // and announces one, which the gateway writer captures and maps back to the
  // app session id.
  const runtimeOptions: AnyRecord = {
    ...clientOptions,
    ...extraRuntimeOptions,
    // Attachments are re-validated server-side: only direct children of the
    // global upload store may reach provider runtimes or their file tools.
    attachments: uniqueAttachments,
    images: uniqueAttachments.filter(isImageAttachmentDescriptor),
    files: uniqueAttachments.filter((descriptor) => !isImageAttachmentDescriptor(descriptor)),
    sessionId,
    cwd: clientOptions.cwd ?? session.project_path ?? undefined,
    projectPath: session.project_path ?? clientOptions.projectPath,
  };

  let failure: string | null = null;
  let enteredRuntime = false;
  try {
    // Runs only now that the session is reserved, because an edit rewinds the
    // conversation here and a rewind for a run that was never admitted cannot
    // be taken back. Inside the try so a rewind that throws still releases the
    // run instead of leaving the session processing forever.
    await beforeRun?.(run, lease, runtimeOptions);
    const onTurnAccepted = runtimeOptions.onTurnAccepted;
    // Native admission starts isolated naming while the main turn continues on its own thread.
    runtimeOptions.onTurnAccepted = (...args: unknown[]) => {
      if (typeof onTurnAccepted === 'function') onTurnAccepted(...args);
      sessionTitleService.start(sessionId, command, userId);
    };
    receipt?.attach(runtimeOptions);
    if (sessionHistoryOperationsService.supports(sessionId)) run.historyVersion = sessionStateDb.get(sessionId).historyVersion;
    enteredRuntime = true;
    await dependencies.runtime.run(provider, command, runtimeOptions, receipt?.writer ?? run.writer, lease);
    receipt?.finish();
    if (!receipt || receipt.isAccepted) sessionTitleService.start(sessionId, command, userId);
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    console.error(`[Chat] Provider runtime "${provider}" failed`, { sessionId, error: failure });
    receipt?.rejected(error, enteredRuntime);
    if (ws && (!receipt || receipt.isAccepted)) sendProtocolError(ws, error instanceof AppError ? error.code : 'RUN_FAILED', failure, sessionId, { operationId: data.operationId });
  } finally {
    // Safety net: a runtime that crashed (or resolved) without emitting its
    // terminal `complete` would otherwise leave the session stuck in
    // "processing" forever on every connected client. Scoped to THIS run —
    // a queued message can start the session's next run before this promise
    // settles, and the session-keyed completeRun would kill that new run.
    chatRunRegistry.completeRunIfCurrent(run, { exitCode: 1 });
    try { await afterRun?.(failure); } finally { lease.release(); }
  }

  return { started: true, error: failure };
}

/**
 * Reports a `chat.side_question` refusal to the asking socket only, in the
 * same `kind` other side-question events use, so the client does not need a
 * second error shape for "this side question never started".
 *
 * `sideQuestion` carries the existing row on a duplicate id, so the asker
 * upserts its real state instead of marking a good answer failed.
 */
function sendSideQuestionError(
  ws: WebSocket,
  sessionId: string,
  sideQuestionId: string,
  error: string,
  sideQuestion?: SideQuestion,
): void {
  const event: SideQuestionEvent = {
    kind: 'side_question',
    sessionId,
    sideQuestionId,
    phase: 'error',
    error,
    sideQuestion,
    timestamp: new Date().toISOString(),
  };
  sendJson(ws, event);
}

/**
 * A side question's whole text sits in a service-memory row for as long as
 * the session lives, and every character of it broadcasts to every connected
 * tab on `started`. No model takes an input anywhere near this large either,
 * so refusing past it costs nothing a real question would ever hit.
 */
const MAX_SIDE_QUESTION_LENGTH = 100_000;

/**
 * Handles `chat.side_question`: asks a question on the side while a turn
 * runs, or while only background work runs. Unlike `chat.send`, it never
 * calls `chatRunRegistry.startRun`, so it never competes with (or waits
 * behind) the session's main turn.
 *
 * The provider-native session id and project path come from the session row,
 * never from the client; only the question, its id and the model come from
 * the frame.
 */
function handleChatSideQuestion(
  ws: WebSocket,
  data: AnyRecord,
  dependencies: ChatWebSocketDependencies,
): void {
  const sideQuestionId = typeof data.sideQuestionId === 'string' ? data.sideQuestionId : '';
  const idLooksValid = SIDE_QUESTION_ID_PATTERN.test(sideQuestionId);
  const rawSessionId = typeof data.sessionId === 'string' ? data.sessionId.trim() : '';

  const resolved = resolveSendTarget(ws, data, dependencies, 'chat.side_question');
  if (!resolved) {
    // resolveSendTarget already sent its own protocol_error; a valid-looking
    // id additionally gets the side-question-shaped refusal the client reads
    // to clear a pending pair it drew optimistically.
    if (idLooksValid) {
      sendSideQuestionError(ws, rawSessionId, sideQuestionId, 'chat.side_question could not be started for that session.');
    }
    return;
  }

  const { sessionId, session, provider } = resolved;

  if (!idLooksValid) {
    sendSideQuestionError(ws, sessionId, sideQuestionId, 'sideQuestionId must be 1 to 100 characters of [A-Za-z0-9_-].');
    return;
  }

  if (!providerCapabilitiesService.getProviderCapabilities(provider).supportsSideQuestions) {
    sendSideQuestionError(ws, sessionId, sideQuestionId, `Provider "${provider}" has no side questions.`);
    return;
  }

  const question = typeof data.question === 'string' ? data.question.trim() : '';
  if (!question) {
    sendSideQuestionError(ws, sessionId, sideQuestionId, 'chat.side_question requires a non-empty question.');
    return;
  }

  if (question.length > MAX_SIDE_QUESTION_LENGTH) {
    sendSideQuestionError(
      ws,
      sessionId,
      sideQuestionId,
      `chat.side_question question must be at most ${MAX_SIDE_QUESTION_LENGTH} characters.`,
    );
    return;
  }

  // Looked up across every session, not just this one, so a duplicate from
  // another session is refused instead of leaking into it. The existing
  // question is only attached to the refusal when it belongs to the asker's
  // own session — never leak another session's question to this one.
  const existing = sideQuestionsService.getById(sideQuestionId);
  if (existing) {
    sendSideQuestionError(
      ws,
      sessionId,
      sideQuestionId,
      'A side question with that id already exists.',
      existing.sessionId === sessionId ? existing : undefined,
    );
    return;
  }

  // Checked here, not inside `ask`, so the refusal stays asker-only like
  // every other pre-start refusal above — `ask`'s own notify broadcasts to
  // every tab, which is right once a question has actually started, not for
  // one that never will. A slot frees as soon as `ask` settles or `dismiss`
  // removes a running question (both delete from the service's `controllers`
  // that `countRunning` reads).
  if (sideQuestionsService.countRunning(sessionId) >= MAX_CONCURRENT_SIDE_QUESTIONS_PER_SESSION) {
    sendSideQuestionError(
      ws,
      sessionId,
      sideQuestionId,
      `No more than ${MAX_CONCURRENT_SIDE_QUESTIONS_PER_SESSION} side questions can run at once in a session.`,
    );
    return;
  }

  const options = (data.options ?? {}) as AnyRecord;
  const model = typeof options.model === 'string' && options.model.trim() ? options.model.trim() : null;

  // Not awaited: the frame is accepted as soon as the question is admitted,
  // and the answer streams in through started/delta/done/error broadcasts.
  // `ask` resolves on every runtime/provider failure (an `error` outcome),
  // but a DB error inside it (create/appendAnswer/finish/getById) still
  // rejects the promise; without this `.catch` that is an unhandled
  // rejection, and Node 26 exits the whole process on one of those — every
  // session on the server would go down for one bad `chat.side_question` frame.
  sideQuestionsService
    .ask(
      {
        sessionId,
        provider,
        providerSessionId: session.provider_session_id,
        projectPath: session.project_path,
        sideQuestionId,
        question,
        model,
      },
      dependencies.runtime,
    )
    .catch((error: unknown) => {
      console.error('[Chat] side question "ask" rejected unexpectedly', { sessionId, sideQuestionId, error });
      sendSideQuestionError(ws, sessionId, sideQuestionId, 'chat.side_question failed unexpectedly.');
    });
}

/**
 * Handles `chat.edit-send`: replaces an already-sent message and everything
 * after it with a new turn.
 *
 * Native history operations use a durable revert followed by an independently
 * acknowledged send. Other providers keep their runtime resume contract.
 */
async function handleChatEditSend(
  ws: WebSocket,
  userId: string | number | null,
  data: AnyRecord,
  dependencies: ChatWebSocketDependencies
): Promise<void> {
  const resolved = resolveSendTarget(ws, data, dependencies, 'chat.edit-send');
  if (!resolved) {
    return;
  }

  const { sessionId, session, provider } = resolved;
  const anchorId = typeof data.anchorId === 'string' ? data.anchorId.trim() : '';
  if (!anchorId) {
    sendProtocolError(ws, 'ANCHOR_REQUIRED', 'chat.edit-send requires the anchorId of the message being replaced.', sessionId, inputRefusalContext(data));
    return;
  }

  if (sessionHistoryOperationsService.supports(sessionId)) {
    if (!Number.isSafeInteger(data.historyVersion) || typeof data.operationId !== 'string' || !isClientMessageId(data.operationId)) {
      sendProtocolError(ws, 'EDIT_PREVIEW_REQUIRED', 'Preview the edit and send its historyVersion and UUID operationId.', sessionId, inputRefusalContext(data));
      return;
    }
    let sendStarted = false;
    await dispatchRun(ws, userId, sessionId, session, data, dependencies, {}, async (_run, lease, options) => {
      const operation = await sessionHistoryOperationsService.execute({ sessionId, targetTurnId: anchorId,
        previewToken: data.previewToken, historyVersion: data.historyVersion, operationId: data.operationId, kind: 'edit-send',
        sendClientId: isClientMessageId(options.messageId) ? options.messageId : undefined,
        replacementInput: await verifySessionInput({ content: typeof data.content === 'string' ? data.content : '', images: options.images, files: options.files }),
      }, lease);
      if (operation.status !== 'applied') throw new AppError(operation.error ?? 'The history operation was not applied.', { code: 'EDIT_REVERT_FAILED', statusCode: 409 });
      const sending = sessionHistoryOperationsService.beginSend(sessionId, operation.operationId);
      options.messageId = sending.sendClientId;
      options.onUserInputAccepted = () => sessionHistoryOperationsService.markSendAccepted(sessionId, sending.operationId);
      options.onInputSubmitted = (receipt: ProviderSubmissionReceipt) => sessionHistoryOperationsService.recordSendReceipt(sessionId, sending.operationId, receipt);
      sendStarted = true;
    }, async (error) => { if (sendStarted) await sessionHistoryOperationsService.settleSend(sessionId, data.operationId, error ?? undefined); });
    return;
  }

  let resumeThroughId: string | null;
  try {
    const anchor = await sessionsService.resolveEditAnchor(sessionId, anchorId);
    if (!anchor) {
      sendProtocolError(
        ws,
        'EDIT_NOT_SUPPORTED',
        `Provider "${provider}" cannot replace an already-sent message.`,
        sessionId
      );
      return;
    }
    if (!anchor.found) {
      sendProtocolError(ws, 'ANCHOR_NOT_FOUND', 'That message is no longer in the transcript.', sessionId);
      return;
    }
    resumeThroughId = anchor.resumeThroughId;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    sendProtocolError(ws, 'ANCHOR_LOOKUP_FAILED', `Could not read the transcript: ${message}`, sessionId);
    return;
  }

  await dispatchRun(ws, userId, sessionId, session, data, dependencies,
    { resumeAnchorId: resumeThroughId ?? undefined, resumeFromScratch: resumeThroughId === null },
    (run) => { run.writer.send({ kind: 'history_truncated', provider, sessionId, anchorId }); },
  );
}

// The id a steered message is tracked by becomes its transcript uuid, so it has
// to be one.
/**
 * Handles `chat.steer`: delivers a message into the session's running turn
 * instead of starting a new one. The model reads it at its next tool-call
 * boundary and carries on; the provider echoes it on the run's stream at that
 * moment, which is how every attached tab learns it was read. The sender gets
 * `chat_steer_accepted` once the provider has taken it.
 *
 * Native transitions are retried against the current turn; an idle session
 * admits the same input as a new turn through the ordinary execution lease.
 */
async function handleChatSteer(
  ws: WebSocket,
  userId: string | number | null,
  data: AnyRecord,
  dependencies: ChatWebSocketDependencies
): Promise<void> {
  const resolved = resolveSendTarget(ws, data, dependencies, 'chat.steer');
  if (!resolved) {
    return;
  }

  const { sessionId, session, provider } = resolved;
  const requestedId = typeof data.messageId === 'string' ? data.messageId.trim() : '';
  if (!isClientMessageId(requestedId)) {
    sendProtocolError(ws, 'INVALID_MESSAGE_ID', 'chat.steer requires a stable UUID messageId.', sessionId, { messageId: requestedId });
    return;
  }
  const messageId = requestedId;
  const content = typeof data.content === 'string' ? data.content : '';
  const clientOptions = (data.options ?? {}) as AnyRecord;
  const attachments = readVerifiedAttachments(clientOptions);

  if (!content.trim() && attachments.length === 0) {
    sendProtocolError(ws, 'MESSAGE_REQUIRED', 'chat.steer requires a message.', sessionId, { messageId });
    return;
  }

  let coordinator = inputCoordinators.get(dependencies.runtime);
  if (!coordinator) { coordinator = createChatInputDeliveryCoordinator(); inputCoordinators.set(dependencies.runtime, coordinator); }
  let delivered = false;
  let acceptedRun: ReturnType<typeof chatRunRegistry.getRun>;
  let steerCursor = 0;
  try {
    const outcome = await coordinator.deliver({ sessionId, messageId, reconcile: data.reconcile === true,
      hasInput: () => dependencies.runtime.hasInput?.(provider, sessionId, messageId, session.provider_session_id) ?? Promise.resolve(null),
      steer: async () => {
        // A retry may target another run. Capture its cursor before the runtime can echo the input.
        const run = chatRunRegistry.getRun(sessionId);
        steerCursor = run?.lastSeq ?? 0;
        const accepted = await dependencies.runtime.steer(provider, sessionId, content, {
          ...clientOptions,
          images: attachments.filter(isImageAttachmentDescriptor),
          files: attachments.filter((descriptor) => !isImageAttachmentDescriptor(descriptor)),
          messageId,
          expectedThreadId: resolved.session.provider_session_id,
          expectedTurnId: dependencies.runtime.getActiveTurnId?.(provider, sessionId) ?? data.expectedTurnId,
        });
        if (accepted) acceptedRun = run;
        return accepted;
      },
      start: () => submitChatInputTurn(callbacks => {
        const current = sessionsDb.getSessionById(sessionId);
        if (!current || current.provider_session_id !== session.provider_session_id) throw new AppError('The conversation thread changed.', { code: 'QUESTION_THREAD_CHANGED', statusCode: 409 });
        // Internal admission races are retried by the coordinator; the sender
        // attaches only after this ordinary run has acquired its execution lease.
        return dispatchRun(null, userId, sessionId, current, { content, options: { ...clientOptions, messageId, attachments } }, dependencies, callbacks,
          () => { chatRunRegistry.attachConnection(sessionId, ws); });
      }),
    });
    delivered = outcome === 'delivered';
  } catch (error) {
    sendProtocolError(ws, error instanceof AppError ? error.code : 'STEER_FAILED', error instanceof Error ? error.message : String(error), sessionId,
      { messageId, inputOutcome: error instanceof AppError && error.code === 'STEER_UNKNOWN' ? 'unknown' : 'refused',
        ...(error instanceof AppError ? { errorDetails: error.details } : {}) });
    return;
  }

  // Tells the sender the message is on its way into the turn. From here it is
  // the run's: the echo when Claude reads it, or the run ending without it.
  sendJson(ws, {
    kind: 'chat_steer_accepted',
    sessionId,
    messageId,
    delivered,
    isProcessing: chatRunRegistry.isProcessing(sessionId),
    activeTurnId: dependencies.runtime.getActiveTurnId?.(provider, sessionId) ?? null,
    timestamp: new Date().toISOString(),
  });

  // An idle subscription can predate a run started on a different device.
  // Only join the exact run that accepted this input, never a replacement.
  if (!acceptedRun || ws.readyState !== WS_OPEN_STATE || acceptedRun.writer.hasConnection(ws)) return;
  if (chatRunRegistry.getRun(sessionId) !== acceptedRun) {
    sendJson(ws, { kind: 'history_refresh_required', sessionId });
    return;
  }
  chatRunRegistry.attachConnection(sessionId, ws);
  replayRunEvents(ws, sessionId, steerCursor);
}

function replayRunEvents(ws: WebSocket, sessionId: string, cursor: number): void {
  const run = chatRunRegistry.getRun(sessionId);
  if (!run || cursor >= run.lastSeq) return;
  if (cursor < run.evictedThrough) sendJson(ws, { kind: 'history_refresh_required', sessionId });
  for (const event of chatRunRegistry.replayEvents(sessionId, cursor)) {
    // Private question state comes only from explicit subscriptions.
    if (event.kind !== 'async_question') sendJson(ws, event);
  }
}

/**
 * Handles `chat.abort`: cancels the run for one app session and emits the
 * terminal `complete` on its behalf (runtimes skip their own complete for
 * aborted runs, and the registry drops any duplicate).
 */
async function handleChatAbort(
  ws: WebSocket,
  data: AnyRecord,
  dependencies: ChatWebSocketDependencies
): Promise<void> {
  const sessionId = readRequiredSessionId(data);
  if (!sessionId) {
    sendProtocolError(ws, 'SESSION_ID_REQUIRED', 'chat.abort requires a sessionId.');
    return;
  }

  const run = chatRunRegistry.getRun(sessionId);
  if (!run || run.status !== 'running') {
    sendProtocolError(ws, 'NO_ACTIVE_RUN', `Session "${sessionId}" has no active run.`, sessionId);
    return;
  }

  const success = await dependencies.runtime.abort(run.provider, sessionId);

  // Scoped to the run that was stopped: a stop can take a round trip, and a
  // new run of the session may have started by the time it returns.
  chatRunRegistry.completeRunIfCurrent(run, {
    exitCode: success ? 0 : 1,
    aborted: true,
    turnId: run.nativeTurnId,
  });
}

/**
 * Handles `chat.stop-task`: stops one background task of a session — an
 * agent, a workflow or a backgrounded command that is still going after its
 * turn ended. Unlike `chat.abort` there is no run to consult: the task lives
 * in the provider's held process, which is the only thing that can stop it.
 * The provider then reports the task as stopped on the session's stream, so
 * nothing is echoed back here on success.
 */
async function handleChatStopTask(
  ws: WebSocket,
  data: AnyRecord,
  dependencies: ChatWebSocketDependencies
): Promise<void> {
  const sessionId = readRequiredSessionId(data);
  if (!sessionId) {
    sendProtocolError(ws, 'SESSION_ID_REQUIRED', 'chat.stop-task requires a sessionId.');
    return;
  }

  const taskId = typeof data.taskId === 'string' ? data.taskId.trim() : '';
  if (!taskId) {
    sendProtocolError(ws, 'TASK_ID_REQUIRED', 'chat.stop-task requires a taskId.', sessionId);
    return;
  }

  const session = sessionsDb.getSessionById(sessionId);
  if (!session) {
    sendProtocolError(ws, 'SESSION_NOT_FOUND', `Session "${sessionId}" was not found.`, sessionId);
    return;
  }

  let stopped: boolean;
  try {
    stopped = await dependencies.runtime.stopBackgroundTask(
      session.provider as LLMProvider,
      sessionId,
      taskId,
    );
  } catch (error) {
    // The stop did not take (task still running, or the CLI could not be reached): say so instead of leaving the ✕ silent.
    console.warn(`[chat] Stopping background task ${taskId} of ${sessionId} failed:`, error);
    sendProtocolError(ws, 'TASK_STOP_FAILED', error instanceof Error ? error.message : String(error), sessionId, { taskId });
    return;
  }
  if (!stopped) {
    sendProtocolError(
      ws,
      'NO_SUCH_TASK',
      `Session "${sessionId}" has no running background task "${taskId}".`,
      sessionId,
      // Names the task so the client can settle a chip whose end it missed.
      { taskId },
    );
  }
}

/**
 * Handles `chat.subscribe`: for each requested session, reports whether a run
 * is processing, re-attaches the live stream to this socket, replays missed
 * events (seq > lastSeq), and includes pending permission requests.
 *
 * This single message replaces the old `check-session-status`,
 * `get-pending-permissions`, and Claude-only writer reconnect flows.
 */
function handleChatSubscribe(
  ws: WebSocket,
  subscriptions: Set<string>,
  data: AnyRecord,
  dependencies: ChatWebSocketDependencies
): void {
  const targets = Array.isArray(data.sessions) ? data.sessions : [];
  // The current subscription list supersedes the last view on this socket.
  subscriptions.clear();

  for (const target of targets) {
    if (!target || typeof target !== 'object') {
      continue;
    }

    const sessionId = typeof (target as AnyRecord).sessionId === 'string'
      ? ((target as AnyRecord).sessionId as string).trim()
      : '';
    if (!sessionId) {
      continue;
    }

    subscriptions.add(sessionId);
    const lastSeqRaw = (target as AnyRecord).lastSeq;
    const lastSeq = typeof lastSeqRaw === 'number' && Number.isFinite(lastSeqRaw)
      ? Math.max(0, Math.floor(lastSeqRaw))
      : 0;

    const run = chatRunRegistry.getRun(sessionId);
    const isProcessing = chatRunRegistry.isProcessing(sessionId);

    // Future live events for this run should land on the socket that asked —
    // this is what makes mid-stream page refreshes work for all providers.
    // A session whose turn ended but whose background work is still going
    // keeps producing events through the same writer (task progress, the
    // turn the CLI pushes when a task reports), so a tab opened during that
    // work attaches too; the registry keeps the run while the work lasts.
    if (isProcessing || dependencies.runtime.hasBackgroundWork(sessionId)) {
      chatRunRegistry.attachConnection(sessionId, ws);
    }

    // Pending approvals are tracked under the app session id inside the
    // Claude runtime, so they can be looked up directly.
    const pendingPermissions = dependencies.runtime.getPendingApprovalsForSession(sessionId);
    const provider = (run?.provider ?? sessionsDb.getSessionById(sessionId)?.provider) as LLMProvider | undefined;

    sendJson(ws, {
      kind: 'chat_subscribed',
      sessionId,
      isProcessing,
      lastSeq: run?.lastSeq ?? 0,
      pendingPermissions,
      activeTurnId: provider ? dependencies.runtime.getActiveTurnId?.(provider, sessionId) ?? null : null,
      asyncQuestions: asyncQuestionsService.list(sessionId),
      questionThreadId: sessionsDb.getSessionById(sessionId)?.provider_session_id ?? undefined,
      timestamp: new Date().toISOString(),
    });

    // Replay only for RUNNING runs, strictly after the ack. Completed runs
    // are fully persisted to the provider transcript and served over REST —
    // replaying them (e.g. after a page reload where the client's lastSeq is
    // 0) would duplicate messages the history fetch already returned.
    if (isProcessing) {
      const cursor = run && lastSeq > run.lastSeq ? 0 : lastSeq;
      replayRunEvents(ws, sessionId, cursor);
    }
  }
}

/**
 * Handles `chat.permission-response`: forwards a tool-approval decision to the
 * pending approval resolver (Claude is the only provider with interactive
 * approvals today, but the message is intentionally provider-neutral).
 */
function handlePermissionResponse(data: AnyRecord, dependencies: ChatWebSocketDependencies): void {
  if (typeof data.requestId !== 'string' || data.requestId.length === 0) {
    return;
  }

  dependencies.runtime.resolveToolApproval(data.requestId, {
    allow: Boolean(data.allow),
    updatedInput: data.updatedInput,
    message: typeof data.message === 'string' ? data.message : undefined,
    rememberEntry: data.rememberEntry,
  });
}

/**
 * Handles authenticated chat websocket messages used by the main chat panel.
 *
 * Inbound protocol (client to server):
 * - `chat.send`                { sessionId, content, options? }
 * - `chat.reconcile-input`     { sessionId, options: { messageId } } (receipt lookup only)
 * - `chat.side_question`       { sessionId, sideQuestionId, question, options?: { model? } }
 * - `chat.steer`               { sessionId, messageId, content, options? }
 * - `chat.abort`               { sessionId }
 * - `chat.stop-task`           { sessionId, taskId }
 * - `chat.subscribe`           { sessions: [{ sessionId, lastSeq? }] }
 * - `chat.permission-response` { requestId, allow, updatedInput?, message?, rememberEntry? }
 *
 * Outbound protocol (server to client): every frame is `kind`-based — either
 * a provider `NormalizedMessage` (with `seq`) or a gateway event
 * (`chat_subscribed`, `chat_steer_accepted`, `session_upserted`,
 * `loading_progress`, `protocol_error`, `side_question`).
 */
/**
 * Runs a turn for a session with no client attached.
 *
 * Used by scheduled messages, which fire from a timer: there is no socket to
 * report errors to and no audience to stream to. The run is registered exactly
 * like an interactive one, so anyone who opens the session while it is going
 * subscribes and replays it from the start, and the session shows as busy
 * everywhere in the meantime.
 *
 * Resolves when the provider run settles. Returns false when the session has
 * gone away or is busy without `interruptActiveRun`, which the caller reports
 * on the schedule.
 */
export async function runDetachedChatTurn(
  input: {
    sessionId: string;
    userId: string | number | null;
    content: string;
    options?: AnyRecord;
    /**
     * Aborts a run already in progress instead of refusing to start. A
     * scheduled message sets this: the user picked the time knowing it might
     * land mid-run, so the timer outranks whatever is running.
     */
    interruptActiveRun?: boolean;
  },
  dependencies: ChatWebSocketDependencies,
): Promise<ChatTurnDispatchResult> {
  const session = sessionsDb.getSessionById(input.sessionId);
  if (!session) {
    return { started: false, error: 'The session no longer exists.' };
  }

  const provider = session.provider as LLMProvider;
  if (!dependencies.runtime.hasRuntime(provider)) {
    return { started: false, error: `Provider "${provider}" is not available.` };
  }

  const activeRun = chatRunRegistry.getRun(input.sessionId);
  if (activeRun && activeRun.status === 'running') {
    if (!input.interruptActiveRun) {
      return { started: false, error: 'A run was already in progress for this session.', deferred: true };
    }
    // Same shape as `chat.abort`: cancel the provider run and emit the
    // terminal `complete` on its behalf, so every watching client sees the
    // interrupted run end before this turn's stream begins. The interrupted
    // run's own dispatch settles later through completeRunIfCurrent, which is
    // scoped to that run and cannot touch the one started here.
    const aborted = await dependencies.runtime.abort(activeRun.provider, input.sessionId);
    chatRunRegistry.completeRunIfCurrent(activeRun, {
      exitCode: aborted ? 0 : 1,
      aborted: true,
      turnId: activeRun.nativeTurnId,
    });
  }

  return dispatchRun(
    null,
    input.userId,
    input.sessionId,
    session,
    { sessionId: input.sessionId, content: input.content, options: input.options ?? {} },
    dependencies,
  );
}

export function handleChatConnection(
  ws: WebSocket,
  request: AuthenticatedWebSocketRequest,
  dependencies: ChatWebSocketDependencies
): void {
  console.log('[INFO] Chat WebSocket connected');
  connectedClients.add(ws);
  // Only explicit session subscriptions may receive private answer payloads.
  const subscriptions = new Set<string>();
  const stopQuestionEvents = asyncQuestionsService.subscribe((questionMessage) => {
    if (!subscriptions.has(questionMessage.sessionId)) return;
    sendJson(ws, { kind: 'async_question', sessionId: questionMessage.sessionId, questionMessage });
  });

  const userId = readRequestUserId(request);

  ws.on('message', async (rawMessage) => {
    try {
      const parsed = parseIncomingJsonObject(rawMessage);
      if (!parsed) {
        throw new Error('Invalid websocket payload');
      }

      const data = parsed as AnyRecord;
      const messageType = typeof data.type === 'string' ? data.type : '';

      switch (messageType) {
        case 'websocket.ping':
          if (Number.isSafeInteger(data.nonce)) sendJson(ws, { kind: 'websocket_pong', nonce: data.nonce, timestamp: Date.now() });
          return;
        case 'chat.edit-send':
          await handleChatEditSend(ws, userId, data, dependencies);
          return;
        case 'chat.reconcile-input':
          await handleChatInputReceipt(ws, data, dependencies);
          return;
        case 'chat.send':
          await handleChatSend(ws, userId, data, dependencies);
          return;
        case 'chat.side_question':
          handleChatSideQuestion(ws, data, dependencies);
          return;
        case 'chat.steer':
          await handleChatSteer(ws, userId, data, dependencies);
          return;
        case 'chat.answer-question':
          await answerAsyncQuestions(data, dependencies.runtime, (sessionId, command, extraOptions) => {
            const resolved = resolveSendTarget(ws, { sessionId }, dependencies, 'chat.answer-question');
            if (!resolved) return Promise.resolve({ started: false, error: 'Session not found.' });
            const { session } = resolved;
            const options = { model: session.model, effort: session.effort, permissionMode: session.permission_mode ?? 'default' };
            return dispatchRun(ws, readRequestUserId(request), sessionId, session, { content: command, options }, dependencies, extraOptions);
          }, (sessionId, questionMessageId, error) => sendProtocolError(ws, 'QUESTION_REPLY_FAILED', error, sessionId, { questionMessageId }));
          return;
        case 'chat.abort':
          await handleChatAbort(ws, data, dependencies);
          return;
        case 'chat.stop-task':
          await handleChatStopTask(ws, data, dependencies);
          return;
        case 'chat.subscribe':
          handleChatSubscribe(ws, subscriptions, data, dependencies);
          return;
        case 'chat.permission-response':
          handlePermissionResponse(data, dependencies);
          return;
        default:
          sendProtocolError(ws, 'UNKNOWN_MESSAGE_TYPE', `Unknown message type "${messageType}".`);
          return;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[ERROR] Chat WebSocket error:', message);
      sendProtocolError(ws, 'INTERNAL_ERROR', message);
    }
  });

  ws.on('close', () => {
    stopQuestionEvents();
    console.log('[INFO] Chat client disconnected');
    connectedClients.delete(ws);
  });
}
