import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Paperclip } from 'lucide-react';

import { MigrationOperationError } from '@/modules/chat/composer/MigrationOperationError';
import { ForkOperationError } from '@/modules/chat/composer/ForkOperationError';
import { NativeRunError } from '@/modules/chat/composer/NativeRunError';
import { useSessionMetadata } from '@/modules/chat/hooks/useSessionMetadata';
import { useNativeQueue } from '@/modules/chat/hooks/useNativeQueue';
import { QueuedMessageMotionProvider } from '@/modules/chat/context/QueuedMessageMotionContext';
import { MetadataOperationError } from '@/modules/chat/composer/MetadataOperationError';
import { useNativeComposerControls } from '@/modules/chat/hooks/useNativeComposerControls';
import { useComposerActionError } from '@/modules/chat/hooks/useComposerActionError';
import { HistoryOperationError } from '@/modules/chat/composer/HistoryOperationError';
import { restoreHistoryDraftAttachments } from '@/modules/chat/utils/historyDraftAttachments';
import type { SessionRestoredInput, SessionHistoryOperation, ChatMessage, LLMProvider, Project, ProjectSession, SessionEstablishedContext, SessionNavigationOptions, TranscriptComment } from '@/shared/types';
import { useHistoryOperationPreview } from '@/modules/chat/hooks/useHistoryOperationPreview';
import { SessionHistoryPreviewModal } from '@/modules/chat/modals/SessionHistoryPreviewModal';
import { useTasksSettings } from '@/modules/task-master';
import { usePaletteOpsRegister } from '@/modules/command-palette';
import { useWebSocket } from '@/shared/context/WebSocketContext';
import PermissionContext from '@/modules/chat/context/PermissionContext';
import { MarkdownWorkspaceContext } from '@/modules/chat/context/MarkdownWorkspaceContext';
import { TranscriptSessionContext } from '@/modules/chat/context/TranscriptSessionContext';
import { api, readApiJson } from '@/shared/api';
import { useChatProviderState } from '@/modules/chat/hooks/useChatProviderState';
import { FailureNotice } from '@/shared/ui/FailureNotice';
import { useScheduledMessages } from '@/modules/chat/composer/useScheduledMessages';
import { useChatSessionState } from '@/modules/chat/hooks/useChatSessionState';
import { useChatResultRead } from '@/modules/chat/hooks/useChatResultRead';
import { getIntrinsicMessageKey } from '@/modules/chat/utils/messageKeys';
import { useChatRealtimeHandlers } from '@/modules/chat/hooks/useChatRealtimeHandlers';
import { useChatComposerState } from '@/modules/chat/hooks/useChatComposerState';
import { useSessionStore } from '@/modules/chat/hooks/useSessionStore';
import { useEscapeToAbortSession } from '@/modules/chat/hooks/useEscapeToAbortSession';
import {
  useProcessingSessions,
  useSessionProtectionActions,
} from '@/shared/context/SessionProtectionContext';
import ChatMessagesPane from '@/modules/chat/transcript/ChatMessagesPane';
import ChatComposer from '@/modules/chat/composer/ChatComposer';
import CommandResultModal from '@/modules/chat/modals/CommandResultModal';
import ModelLibraryPanel from '@/modules/chat/modals/ModelLibraryPanel';
import { useCodexInteractions } from '@/modules/chat/hooks/useCodexInteractions';
import { ComposerTranscriptOverlay } from '@/modules/chat/composer/ComposerTranscriptOverlay';
import { Dialog, DialogContent, DialogTitle, ScrollOverlayLayout } from '@/shared/ui';
import '@/modules/chat/composer/composerOverlay.css';
import '@/modules/chat/transcript/transcriptFloatingSurface.css';

type ChatInterfaceProps = {
  isActive: boolean;
  selectedProject: Project | null;
  selectedSession: ProjectSession | null;
  /** The session id the route names, when it names one; see `routeSessionId` on the composer. */
  routeSessionId?: string | null;
  ws: WebSocket | null;
  sendMessage: (message: unknown) => void;
  onFileOpen?: (filePath: string, diffInfo?: any) => void;
  onNavigateToSession?: (targetSessionId: string, options?: SessionNavigationOptions) => void;
  onSessionEstablished?: (sessionId: string, context: SessionEstablishedContext) => void;
  onShowSettings?: () => void;
  showRawParameters?: boolean;
  showThinking?: boolean;
  sendByCtrlEnter?: boolean;
  externalMessageUpdate?: number;
  newSessionTrigger?: number;
  onTaskClick?: (...args: unknown[]) => void;
  onShowAllTasks?: (() => void) | null;
};

/**
 * Used by the project-workspace module (via the chat barrel) to render a
 * project session's chat tab; it owns the session, provider, realtime and
 * composer state that ChatMessagesPane and ChatComposer render.
 */
function ChatInterface({
  isActive,
  selectedProject,
  selectedSession,
  routeSessionId = null,
  ws,
  sendMessage,
  onFileOpen,
  onNavigateToSession,
  onSessionEstablished,
  onShowSettings,
  showRawParameters,
  showThinking,
  sendByCtrlEnter,
  externalMessageUpdate,
  newSessionTrigger,
  onShowAllTasks,
}: ChatInterfaceProps) {
  const { tasksEnabled, isTaskMasterInstalled } = useTasksSettings();
  const { subscribe, isConnected } = useWebSocket();
  const { t } = useTranslation('chat');
  // The existing model library is also reachable while a conversation has messages.
  const [modelLibraryOpen, setModelLibraryOpen] = useState(false);
  const openModelLibrary = useCallback(() => setModelLibraryOpen(true), []);
  const operationScope = selectedSession?.id ?? (selectedProject ? `project:${selectedProject.projectId}` : 'new');
  const actionErrors = useComposerActionError(operationScope);
  const reportInputFailure = useCallback((message: string, title?: string) => {
    actionErrors.begin()(title ?? t('operationError.title'), new Error(message));
  }, [actionErrors.begin, t]);
  const processingSessions = useProcessingSessions();
  const {
    markSessionProcessing: onSessionProcessing,
    markSessionIdle: onSessionIdle,
    markSessionBackground: onSessionBackground,
    getSessionActivity,
  } = useSessionProtectionActions();

  const sessionStore = useSessionStore();
  const { getMessages: getSessionMessages } = sessionStore;
  const streamTimerRef = useRef<number | null>(null);
  const accumulatedStreamRef = useRef('');
  // When each session's `chat.subscribe` was last sent; idle acks older than
  // a later local request are discarded as stale.
  const statusCheckSentAtRef = useRef(new Map<string, number>());
  // Highest live `seq` observed per session. Written by the realtime handler
  // on every sequenced frame, read whenever a `chat.subscribe` is sent so the
  // server replays only the events this client actually missed.
  const lastSeqRef = useRef(new Map<string, number>());

  const resetStreamingState = useCallback(() => {
    if (streamTimerRef.current) {
      clearTimeout(streamTimerRef.current);
      streamTimerRef.current = null;
    }
    accumulatedStreamRef.current = '';
  }, []);

  const {
    chatMessages,
    addMessage,
    sessionActivity,
    isProcessing,
    canAbortSession,
    currentSessionId,
    setCurrentSessionId,
    isLoadingSessionMessages,
    sessionLoadError,
    retrySessionLoad,
    isLoadingMoreMessages,
    hasMoreMessages,
    isUserScrolledUp,
    setIsUserScrolledUp,
    tokenBudget,
    setTokenBudget,
    visibleMessageCount,
    visibleMessages,
    loadEarlierMessages,
    refillHistory,
    createDiff,
    scrollContainerRef,
    scrollController,
    scrollToBottom,
    scrollToBottomAndReset,
    handleUserScrollUp,
    handleScroll,
    requestLatestMessages,
  } = useChatSessionState({
    isActive,
    selectedProject,
    selectedSession,
    ws,
    sendMessage,
    externalMessageUpdate,
    newSessionTrigger,
    processingSessions,
    onSessionIdle,
    resetStreamingState,
    statusCheckSentAtRef,
    lastSeqRef,
    sessionStore,
  });
  const codexInteractions = useCodexInteractions(selectedSession?.id ?? currentSessionId);
  const latestMessage = isProcessing ? chatMessages.at(-1) : undefined;
  const agentRevision = useMemo(() => chatMessages.filter(message => message.subagent?.nativeHistory)
    .map(message => [message.toolId, message.subagent?.status, message.taskStatus?.status].join(':')).join('|'), [chatMessages]);
  const observedUserMessageIds = useMemo(() => getSessionMessages(selectedSession?.id ?? currentSessionId ?? '')
    .filter((message) => message.kind === 'text' && message.role === 'user').map((message) => message.id),
  [chatMessages, selectedSession?.id, currentSessionId, getSessionMessages]);

  const {
    provider,
    setProvider,
    providerModels,
    currentProviderEffort,
    currentProviderEffortOptions,
    currentProviderModel,
    currentProviderModelOptions,
    permissionMode,
    permissionModeError,
    permissionModeSaving,
    pendingPermissionRequests,
    setPendingPermissionRequests,
    availablePermissionModes,
    selectPermissionMode,
    providerModelCatalog,
    providerModelsLoading,
    refreshProviderModels,
    providerModelActions,
    selectProviderModel,
    seedSessionSelection,
    applyNativeSessionSettings,
    savesPickOnSession,
    selectProviderEffort,
    resolvePermissionModeForProvider,
    supportsMessageEditing,
    supportsSessionForking,
    supportsSideQuestions,
    supportsSteering,
    supportsContextClearing,
  } = useChatProviderState({
    selectedSession,
    selectedProject,
    newSessionTrigger,
    currentSessionId,
  });

  // Brand-new conversation: the composer allocated a stable session id via
  // the session gateway before the first send. Record it locally and put it
  // in the URL — this id never changes again, so there is no later handoff.
  const handleSessionEstablished = useCallback<NonNullable<ChatInterfaceProps['onSessionEstablished']>>((sessionId, context) => {
    seedSessionSelection({
      provider: context.provider,
      sessionId,
      selection: context.selection,
      projectPath: context.project.fullPath,
      newSessionTrigger: context.newSessionTrigger,
    });
    setCurrentSessionId(sessionId);
    onSessionEstablished?.(sessionId, context);
    onNavigateToSession?.(sessionId);
  }, [seedSessionSelection, setCurrentSessionId, onSessionEstablished, onNavigateToSession]);

  /**
   * Clears the open session's context: the conversation stays on screen, with
   * a divider where the clear happened, and the next message starts fresh.
   */
  const handleClearContext = useCallback(async () => {
    const sessionId = selectedSession?.id || currentSessionId;
    if (routeSessionId && routeSessionId !== sessionId) return;
    if (!supportsContextClearing) {
      addMessage({ type: 'assistant', content: t('misc.clearContextUnsupported'), timestamp: Date.now() });
      return;
    }
    // A chat that has not sent its first message has no context yet.
    if (!sessionId) {
      addMessage({ type: 'assistant', content: t('misc.clearContextEmpty'), timestamp: Date.now() });
      return;
    }

    try {
      const response = await api.clearSessionContext(sessionId);
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.error?.message || payload?.message || `HTTP ${response.status}`);
      }
      if (!payload?.data?.cleared) {
        addMessage({ type: 'assistant', content: t('misc.clearContextEmpty'), timestamp: Date.now() });
        return;
      }
      // The counter described the context that was just left behind.
      setTokenBudget(null);
      // Brings in the divider the server now ends the history with.
      await requestLatestMessages(sessionId, true);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      addMessage({ type: 'error', content: t('misc.clearContextFailed', { message }), timestamp: Date.now() });
    }
  }, [addMessage, currentSessionId, requestLatestMessages, routeSessionId, selectedSession?.id, setTokenBudget, supportsContextClearing, t]);

  const sessionMetadata = useSessionMetadata(selectedSession?.id ?? routeSessionId ?? currentSessionId ?? null, subscribe);
  const { refresh: refreshSessionMetadata } = sessionMetadata;
  const nativeComposer = useNativeComposerControls({
    provider,
    sessionId: selectedSession?.id ?? routeSessionId ?? currentSessionId ?? null,
    draftScope: `${provider}:${selectedProject?.projectId ?? ''}:${newSessionTrigger ?? 0}`,
    snapshot: sessionMetadata.data,
    metadataError: sessionMetadata.error,
    onRefresh: refreshSessionMetadata,
    isRunning: isProcessing,
    turnId: codexInteractions.turnId,
  });
  const lastTurnPermission = nativeComposer.controls?.runningSettings;
  const effectivePermissionMode = lastTurnPermission?.approvalPolicy
    ? lastTurnPermission.approvalPolicy !== 'never' ? 'default'
      : lastTurnPermission.permissions === ':danger-full-access' ? 'bypassPermissions' : 'acceptEdits'
    : permissionMode;
  useEffect(() => {
    const sessionId = selectedSession?.id ?? routeSessionId;
    if (sessionId && sessionMetadata.data?.native) applyNativeSessionSettings(sessionId, sessionMetadata.data.native.settings);
  }, [selectedSession?.id, routeSessionId, sessionMetadata.data, applyNativeSessionSettings]);
  const nativeQueue = useNativeQueue(selectedSession?.id ?? routeSessionId ?? null, Boolean(sessionMetadata.data?.native && sessionMetadata.data.capabilities.queue.supported), subscribe);
  const historyPreview = useHistoryOperationPreview(selectedSession?.id ?? routeSessionId);
  const annotationScope = selectedSession?.id ?? routeSessionId ?? currentSessionId ?? null;
  // Selection notes belong to one conversation and cannot leak into another session's composer.
  const [annotations, setAnnotations] = useState<{ scope: string | null; quote: string; comments: TranscriptComment[]; resetKey: number }>(() => ({ scope: annotationScope, quote: '', comments: [], resetKey: 0 }));
  const quotedSelection = annotations.scope === annotationScope ? annotations.quote : '';
  const transcriptComments = annotations.scope === annotationScope ? annotations.comments : [];

  const {
    input,
    setInput,
    submitDraftAction,
    editorRef,
    inputElementRef,
    editorScope,
    isInputExpanded,
    slashCommandsCount,
    filteredCommands,
    frequentCommands,
    commandQuery,
    showCommandMenu,
    selectedCommandIndex,
    resetCommandMenuState,
    handleCommandSelect,
    handleToggleCommandMenu,
    showFileDropdown,
    isFileDropdownLoading,
    filteredFiles,
    selectedFileIndex,
    mentionPaths,
    selectFile,
    attachedFiles,
    setAttachedFiles,
    attachmentRejections,
    dismissAttachmentRejections,
    getRootProps,
    getInputProps,
    isDragActive,
    openAttachmentPicker,
    handleSubmit,
    uploadFailure,
    handleSendMenuChoice,
    queuedDraft,
    editQueuedDraft,
    deleteQueuedDraft,
    pendingInputs,
    handleInputOutcome,
    retryWriterConflict,
    restorePendingInput,
    retryPendingInput,
    discardPendingInput,
    serializeRestoration,
    retainRestoredInput,
    handleVoiceTranscript,
    handleEditorChange,
    handleKeyDown,
    handlePaste,
    handleEditorCursorChange,
    handleInputExpandedChange,
    handleAbortSession,
    handlePermissionDecision,
    handleGrantToolPermission,
    commandModalPayload,
    closeCommandModal,
    editingAnchorId,
    beginEditMessage,
    cancelEditMessage,
  } = useChatComposerState({
    selectedProject,
    selectedSession,
    currentSessionId,
    newSessionTrigger,
    provider,
    permissionMode,
    currentProviderModel,
    currentProviderEffort,
    nativeStartupSettings: nativeComposer.startupSettings,
    isLoading: isProcessing,
    canAbortSession,
    tokenBudget,
    sendMessage,
    isConnected,
    sendByCtrlEnter,
    supportsSteering,
    expectedTurnId: codexInteractions.turnId,
    observedUserMessageIds,
    onSessionProcessing,
    onSessionEstablished: handleSessionEstablished,
    onFileOpen,
    onShowSettings,
    onClearContext: handleClearContext,
    scrollToBottom,
    addMessage,
    onInputFailure: reportInputFailure,
    setIsUserScrolledUp,
    setPendingPermissionRequests,
    resolvePermissionModeForProvider,
    supportsSideQuestions,
    routeSessionId,
    confirmHistoryEdit: sessionMetadata.data?.capabilities.history.supported ? historyPreview.confirm : undefined,
    enqueueNative: sessionMetadata.data?.native && sessionMetadata.data.capabilities.queue.supported ? nativeQueue.enqueue : undefined,
    submitNativeQueue: nativeQueue.enqueue,
    cancelNativeQueueInput: async (messageId) => {
      if (nativeQueue.intent?.clientId !== messageId) return;
      if (!(await nativeQueue.cancelIntent())) throw new Error(t('submissionQueue.waitForReceipt'));
      nativeQueue.clearIntent();
    },
    quotedSelection,
    transcriptComments,
    onTranscriptAnnotationsConsumed: () => setAnnotations(current => current.scope === annotationScope ? { ...current, quote: '', comments: [], resetKey: current.resetKey + 1 } : current),
  });

  const historyDraftSessionRef = useRef(selectedSession?.id);
  useEffect(() => { historyDraftSessionRef.current = selectedSession?.id; }, [selectedSession?.id]);

  const restoreHistoryDraft = useCallback((draft: SessionRestoredInput, beforeRestore?: () => Promise<void>) => serializeRestoration(async () => {
    const targetSessionId = selectedSession?.id;
    const files = await restoreHistoryDraftAttachments(draft, targetSessionId);
    if (historyDraftSessionRef.current !== targetSessionId) return;
    await beforeRestore?.();
    if (historyDraftSessionRef.current !== targetSessionId) {
      if (targetSessionId) retainRestoredInput(targetSessionId, draft, files);
      return;
    }
    setInput((current) => [current, draft.content].filter(Boolean).join('\n\n'));
    setAttachedFiles((current) => [...current, ...files]);
    editorRef.current?.focus();
  }), [selectedSession?.id, serializeRestoration, retainRestoredInput, setInput, setAttachedFiles, editorRef]);

  const handleRevertFromMessage = useCallback(async (message: ChatMessage) => {
    const sessionId = selectedSession?.id;
    if (!sessionId || !message.transcriptAnchorId) return;
    const reportError = actionErrors.begin();
    try {
      const preview = await historyPreview.confirm(sessionId, message.transcriptAnchorId, 'revert');
      if (!preview) return;
      const { data: operation } = await readApiJson<{ data: SessionHistoryOperation }>(await api.sessionHistory.revert(sessionId, {
        targetTurnId: message.transcriptAnchorId, previewToken: preview.previewToken, historyVersion: preview.historyVersion, operationId: crypto.randomUUID(),
      }));
      if (operation.status === 'applied') {
        if (operation.restoredInput) await restoreHistoryDraft(operation.restoredInput);
        await requestLatestMessages(sessionId, true);
      }
    } catch (error) { reportError(t('operationError.historyFailed'), error); }
  }, [actionErrors.begin, selectedSession?.id, historyPreview.confirm, restoreHistoryDraft, requestLatestMessages, t]);

  // On WebSocket reconnect, request a bounded persisted-tail sync (deferred
  // while Chat is hidden), then re-subscribe — the
  // `chat_subscribed` ack restores or clears per-session activity, replays
  // missed live events, and re-attaches a still-running stream to this socket.
  const handleWebSocketReconnect = useCallback(async () => {
    if (!selectedProject || !selectedSession) return;
    await requestLatestMessages(selectedSession.id, isActive);
    statusCheckSentAtRef.current.set(selectedSession.id, Date.now());
    sendMessage({
      type: 'chat.subscribe',
      sessions: [{
        sessionId: selectedSession.id,
        lastSeq: lastSeqRef.current.get(selectedSession.id) ?? 0,
      }],
    });
  }, [isActive, requestLatestMessages, selectedProject, selectedSession, sendMessage]);

  useChatRealtimeHandlers({
    isActive,
    subscribe,
    provider,
    selectedSession,
    currentSessionId,
    setTokenBudget,
    pendingPermissionRequests,
    setPendingPermissionRequests,
    streamTimerRef,
    accumulatedStreamRef,
    lastSeqRef,
    statusCheckSentAtRef,
    onSessionProcessing,
    onSessionIdle,
    onSessionBackground,
    getSessionActivity,
    onWebSocketReconnect: handleWebSocketReconnect,
    requestLatestMessages,
    sessionStore,
    onInputOutcome: handleInputOutcome,
  });

  // Lets other modules (the quick settings Commands tab) hand text to the
  // composer: append it after a separating space, then focus the textarea with
  // the caret at the end once React has rendered the new value.
  const insertComposerText = useCallback((text: string) => {
    setInput((previous) => {
      const separator = previous && !/\s$/.test(previous) ? ' ' : '';
      return `${previous}${separator}${text}`;
    });
    window.requestAnimationFrame(() => {
      const editor = editorRef.current;
      if (!editor) {
        return;
      }
      editor.focus();
      const caretPosition = editor.getText().length;
      editor.setSelection(caretPosition, caretPosition);
    });
  }, [setInput, editorRef]);

  usePaletteOpsRegister({ insertComposerText });

  useEscapeToAbortSession({
    canAbortSession,
    onAbortSession: handleAbortSession,
    composerRef: inputElementRef,
  });

  useEffect(() => {
    return () => {
      resetStreamingState();
    };
  }, [resetStreamingState]);

  /**
   * Branches the conversation into a new session that ends at this message,
   * then opens it. The session being viewed is left exactly as it was.
   */
  const handleForkFromMessage = useCallback(async (message: ChatMessage) => {
    const anchorId = message.transcriptAnchorId;
    const sourceSessionId = selectedSession?.id;
    if (!anchorId || !sourceSessionId) return;
    const reportError = actionErrors.begin();

    try {
      const response = await api.forkSession(sourceSessionId, { upToAnchorId: anchorId });
      const payload = await response.json();
      const forkedSessionId = payload?.data?.sessionId;
      if (!response.ok || typeof forkedSessionId !== 'string') {
        throw new Error(payload?.message || `HTTP ${response.status}`);
      }
      onNavigateToSession?.(forkedSessionId);
    } catch (error) {
      console.error('Error forking session:', error);
      reportError(t('operationError.fork'), error);
    }
  }, [actionErrors.begin, onNavigateToSession, selectedSession?.id, t]);

  const boundSessionId = selectedSession?.id || currentSessionId || null;
  const routedSessionId = routeSessionId && routeSessionId !== boundSessionId ? null : boundSessionId;
  const readOnInteraction = useChatResultRead(scrollController, selectedProject?.projectId,
    isActive ? routedSessionId : null, provider);
  const editMessage = useCallback((text: string, cursor: number) => {
    readOnInteraction();
    handleEditorChange(text, cursor);
  }, [handleEditorChange, readOnInteraction]);
  const {
    scheduledMessages, schedule: scheduleMessage, cancel: cancelScheduledMessage,
    busy: scheduleBusy, failure: scheduleFailure, dismissFailure: dismissScheduleFailure, refresh: refreshSchedule,
  } = useScheduledMessages(routedSessionId, subscribe);

  /**
   * Hands the composer's current text to the server to send later, and clears
   * the box as a send would — the message has left the composer either way.
   */
  const handleScheduleMessage = useCallback(async (scheduledFor: Date) => {
    if (!routedSessionId || (routeSessionId && routeSessionId !== routedSessionId)) return;
    await submitDraftAction(async (content) => Boolean(await scheduleMessage({
      content,
      scheduledFor,
      options: { model: currentProviderModel, effort: currentProviderEffort, permissionMode },
    })));
  }, [currentProviderEffort, currentProviderModel, permissionMode, routeSessionId, routedSessionId, scheduleMessage, submitDraftAction]);

  const permissionContextValue = useMemo(() => ({
    pendingPermissionRequests,
    handlePermissionDecision,
  }), [pendingPermissionRequests, handlePermissionDecision]);

  // Lets markdown image paths in the transcript resolve against this project.
  const markdownWorkspaceValue = useMemo(() => ({
    projectId: selectedProject?.projectId ?? null,
  }), [selectedProject?.projectId]);

  // Lets a workflow card fetch its agents' timelines for this session.
  const transcriptSessionValue = useMemo(() => ({ sessionId: currentSessionId }), [currentSessionId]);

  // A composer pick becomes the default for new chats and, when a session is
  // open, is recorded against that session so reopening it restores this model.
  // The empty state picks for any provider, the composer for its own. Either
  // pick also replaces the model a new chat takes from its project.
  const pickProviderModel = useCallback((targetProvider: LLMProvider, model: string) => {
    selectProviderModel(targetProvider, model)
      .then(() => refreshSessionMetadata())
      .catch((error) => console.error('Error changing the model:', error));
  }, [selectProviderModel, refreshSessionMetadata]);
  const handleSelectComposerModel = useCallback((model: string) => {
    pickProviderModel(provider, model);
  }, [pickProviderModel, provider]);

  const handleSelectComposerEffort = useCallback(async (effort: string) => {
    try {
      await selectProviderEffort(provider, effort);
      await refreshSessionMetadata();
    } catch (error) {
      console.error('Error changing the active session reasoning effort:', error);
    }
  }, [provider, selectProviderEffort, refreshSessionMetadata]);

  const selectedProviderLabel =
    provider === 'cursor'
      ? t('messageTypes.cursor')
      : provider === 'codex'
        ? t('messageTypes.codex')
        : provider === 'opencode'
            ? t('messageTypes.opencode', { defaultValue: 'OpenCode' })
          : t('messageTypes.claude');

  if (!selectedProject) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="text-center text-muted-foreground">
          <p className="text-sm">
            {t('projectSelection.startChatWithProvider', {
              provider: selectedProviderLabel,
              defaultValue: 'Select a project to start chatting with {{provider}}',
            })}
          </p>
        </div>
      </div>
    );
  }


  const { onDrop: handleAttachmentDrop, ...attachmentDropProps } = getRootProps();

  return (
    <PermissionContext.Provider value={permissionContextValue}>
      <QueuedMessageMotionProvider scope={routeSessionId ?? selectedSession?.id ?? currentSessionId ?? null}>
      <div {...attachmentDropProps} className="relative h-full min-w-0" data-testid="chat-attachment-dropzone"
        onPointerDownCapture={readOnInteraction} onClickCapture={readOnInteraction} onWheelCapture={readOnInteraction}
        onKeyDownCapture={readOnInteraction} onInputCapture={readOnInteraction} onDropCapture={event => {
          readOnInteraction();
          // CodeMirror otherwise reads dropped files into the prompt as text.
          if (Array.from(event.dataTransfer.types).includes('Files')) handleAttachmentDrop?.(event);
        }}>
      <ScrollOverlayLayout className="h-full" overlay={<ComposerTranscriptOverlay key={selectedSession?.id ?? currentSessionId ?? 'new'}
        questions={provider === 'codex' ? codexInteractions.questions : []}
        permissions={{ pendingPermissionRequests, providerLabel: selectedProviderLabel, handlePermissionDecision, handleGrantToolPermission }}
        showJump={isUserScrolledUp && chatMessages.length > 0} onJump={scrollToBottomAndReset} sendMessage={sendMessage}
        boundSessionId={selectedSession?.id ?? currentSessionId ?? null} routeSessionId={routeSessionId} isConnected={isConnected} />}>
        <MarkdownWorkspaceContext.Provider value={markdownWorkspaceValue}>
          <TranscriptSessionContext.Provider value={transcriptSessionValue}>
            <ChatMessagesPane
              scrollContainerRef={scrollContainerRef}
              scrollController={scrollController}
              isActive={isActive}
              // Folded short pages may not scroll; explicit upward gestures still request the next page.
              onUserScrollUp={handleUserScrollUp}
              onViewportScroll={handleScroll}
              isLoadingSessionMessages={isLoadingSessionMessages}
              sessionLoadError={sessionLoadError}
              onRetrySessionLoad={retrySessionLoad}
              isProcessing={isProcessing}
              chatMessages={chatMessages}
              selectedSession={selectedSession}
              currentSessionId={currentSessionId}
              provider={provider}
              setProvider={setProvider}
              editorRef={editorRef}
              providerModels={providerModels}
              setProviderModel={pickProviderModel}
              providerModelCatalog={providerModelCatalog}
              providerModelActions={providerModelActions}
              providerModelsLoading={providerModelsLoading}
              tasksEnabled={tasksEnabled}
              isTaskMasterInstalled={isTaskMasterInstalled}
              onShowAllTasks={onShowAllTasks}
              setInput={setInput}
              isLoadingMoreMessages={isLoadingMoreMessages}
              hasMoreMessages={hasMoreMessages}
              visibleMessageCount={visibleMessageCount}
              visibleMessages={visibleMessages}
              loadEarlierMessages={loadEarlierMessages}
              createDiff={createDiff}
              onFileOpen={onFileOpen}
              onShowSettings={onShowSettings}
              onGrantToolPermission={handleGrantToolPermission}
              showRawParameters={showRawParameters}
              showThinking={showThinking}
              onQuoteSelected={quote => setAnnotations(current => ({ scope: annotationScope, quote, comments: current.scope === annotationScope ? current.comments : [], resetKey: current.resetKey }))}
              onCommentAdded={comment => setAnnotations(current => ({ scope: annotationScope, quote: current.scope === annotationScope ? current.quote : '', comments: [...(current.scope === annotationScope ? current.comments : []).filter(item => item.id !== comment.id), comment], resetKey: current.resetKey }))}
              onCommentRemoved={id => setAnnotations(current => current.scope === annotationScope ? { ...current, comments: current.comments.filter(comment => comment.id !== id) } : current)}
              anchoredMessageKeys={transcriptComments.map(comment => comment.anchorKey)}
              annotationsResetKey={annotations.resetKey}
              quoteActive={Boolean(quotedSelection)}
              selectedProject={selectedProject}
              // Editing replaces the turn and everything after it, so it is only
              // offered when the session is idle — a half-truncated transcript with
              // a live stream writing into it is not recoverable.
              onRevertFromMessage={sessionMetadata.data?.capabilities.history.supported && !isProcessing ? handleRevertFromMessage : undefined}
              onEditMessage={supportsMessageEditing && Boolean(sessionMetadata.data) && !isProcessing ? beginEditMessage : undefined}
              onForkFromMessage={supportsSessionForking ? handleForkFromMessage : undefined}
              loadImageHistoryPage={refillHistory}
            />
          </TranscriptSessionContext.Provider>
        </MarkdownWorkspaceContext.Provider>

        <ChatComposer
          operationScope={operationScope}
          actionError={actionErrors.error}
          onDismissActionError={actionErrors.dismiss}
          sessionOperations={<>
            {uploadFailure && <div className="chat-content-width mx-auto mb-2">
              <FailureNotice compact title={t('failure.upload')} details={uploadFailure.details}
                onRetry={uploadFailure.retry} retryLabel={t('failure.retryUpload')} onDismiss={uploadFailure.dismiss} />
            </div>}
            {sessionMetadata.data?.capabilities.history.supported && selectedSession?.id && <HistoryOperationError key={`history-${selectedSession.id}`} sessionId={selectedSession.id} subscribe={subscribe} onRestore={restoreHistoryDraft} isConnected={isConnected} />}
            {selectedSession?.id && <MigrationOperationError key={`migration-${selectedSession.id}`} sessionId={selectedSession.id} subscribe={subscribe} />}
            {selectedSession?.id && <ForkOperationError key={`fork-${selectedSession.id}`} sessionId={selectedSession.id} subscribe={subscribe} />}
            {selectedSession?.id && <NativeRunError key={`run-${selectedSession.id}`} sessionId={selectedSession.id} subscribe={subscribe} />}
            {selectedSession?.id && <MetadataOperationError key={`metadata-${selectedSession.id}`} sessionId={selectedSession.id} subscribe={subscribe} />}
          </>}
          nativeQueue={sessionMetadata.data?.capabilities.queue.supported && selectedSession?.id ? {
            sessionId: selectedSession.id, queue: nativeQueue, canStart: !isProcessing,
            writable: Boolean(sessionMetadata.data.capabilities.queue.available), onRestore: restoreHistoryDraft,
          } : undefined}
          pendingPermissionRequests={pendingPermissionRequests}
          handlePermissionDecision={handlePermissionDecision}
          handleGrantToolPermission={handleGrantToolPermission}
          activity={sessionActivity}
          activityKey={latestMessage ? getIntrinsicMessageKey(latestMessage) : null}
          isLoading={isProcessing}
          onAbortSession={handleAbortSession}
          canAbortSession={canAbortSession}
          permissionMode={effectivePermissionMode}
          pendingPermissionMode={permissionMode !== effectivePermissionMode ? permissionMode : undefined}
          availablePermissionModes={availablePermissionModes}
          onSelectPermissionMode={selectPermissionMode}
          providerLabel={selectedProviderLabel}
          effort={currentProviderEffort}
          availableEffortOptions={currentProviderEffortOptions}
          onSelectEffort={handleSelectComposerEffort}
          model={currentProviderModel}
          availableModelOptions={currentProviderModelOptions}
          onSelectModel={handleSelectComposerModel}
          modelsLoading={providerModelsLoading}
          onRefreshModels={refreshProviderModels}
          onManageModels={openModelLibrary}
          permissionModeError={permissionModeError ? t('composer.permissionModeSaveFailed') : null}
          permissionControlsDisabled={nativeComposer.controls?.settingsDisabled}
          nativeControls={nativeComposer.controls ? { ...nativeComposer.controls, settingsDisabled: nativeComposer.controls.settingsDisabled || permissionModeSaving } : undefined}
          backgroundContext={sessionMetadata.data?.capabilities.activities.supported ? {
            sessionId: selectedSession?.id ?? routeSessionId ?? currentSessionId ?? null,
            available: sessionMetadata.data.capabilities.activities.available,
            agentRevision,
            onRefresh: refreshSessionMetadata,
          } : undefined}
          showCodexUsage={provider === 'codex'}
          tokenBudget={tokenBudget}
          isEditingSentMessage={Boolean(editingAnchorId)}
          onCancelEditMessage={cancelEditMessage}
          scheduledMessages={scheduledMessages}
          scheduleBusy={scheduleBusy}
          scheduleNotice={scheduleFailure && (!sessionLoadError || scheduleFailure.action !== 'load') && (
            <FailureNotice compact title={t('failure.schedule.' + scheduleFailure.action)}
              details={scheduleFailure.details} onDismiss={dismissScheduleFailure}
              retryLabel={t('failure.schedule.check')} onRetry={() => void refreshSchedule()} />
          )}
          onScheduleMessage={handleScheduleMessage}
          onCancelScheduledMessage={cancelScheduledMessage}
          slashCommandsCount={slashCommandsCount}
          onToggleCommandMenu={handleToggleCommandMenu}
          onSubmit={handleSubmit}
          queuedDraft={queuedDraft}
          onEditQueuedDraft={editQueuedDraft}
          onDeleteQueuedDraft={deleteQueuedDraft}
          onSendMenuChoice={handleSendMenuChoice}
          supportsSteering={supportsSteering}
          pendingInputs={pendingInputs}
          quotedSelection={quotedSelection}
          transcriptComments={transcriptComments}
          onRemoveQuotedSelection={() => setAnnotations(current => current.scope === annotationScope ? { ...current, quote: '' } : current)}
          onClearTranscriptComments={() => setAnnotations(current => current.scope === annotationScope ? { ...current, comments: [], resetKey: current.resetKey + 1 } : current)}
          onRetryWriterConflict={retryWriterConflict}
          onRestorePendingInput={restorePendingInput}
          onRetryPendingInput={retryPendingInput}
          onDiscardPendingInput={discardPendingInput}
          attachedFiles={attachedFiles}
          onRemoveAttachment={(index) =>
            setAttachedFiles((previous) =>
              previous.filter((_, currentIndex) => currentIndex !== index),
            )
          }
          attachmentRejections={attachmentRejections}
          onDismissAttachmentRejections={dismissAttachmentRejections}
          showFileDropdown={showFileDropdown}
          isFileDropdownLoading={isFileDropdownLoading}
          filteredFiles={filteredFiles}
          selectedFileIndex={selectedFileIndex}
          onSelectFile={selectFile}
          filteredCommands={filteredCommands}
          selectedCommandIndex={selectedCommandIndex}
          onCommandSelect={handleCommandSelect}
          onCloseCommandMenu={resetCommandMenuState}
          isCommandMenuOpen={showCommandMenu}
          frequentCommands={commandQuery ? [] : frequentCommands}
          getInputProps={getInputProps as (...args: unknown[]) => Record<string, unknown>}
          openAttachmentPicker={openAttachmentPicker}
          inputElementRef={inputElementRef}
          editorScope={editorScope}
          mentionPaths={mentionPaths}
          editorRef={editorRef}
          input={input}
          onVoiceTranscript={handleVoiceTranscript}
          onEditorChange={editMessage}
          onEditorCursorChange={handleEditorCursorChange}
          onInputExpandedChange={handleInputExpandedChange}
          onEditorKeyDown={handleKeyDown}
          onEditorPaste={handlePaste}
          placeholder={t('input.placeholder', { provider: selectedProviderLabel })}
          isInputExpanded={isInputExpanded}
          supportsSideQuestions={supportsSideQuestions}
        />
      </ScrollOverlayLayout>
      {isDragActive && <div data-testid="chat-attachment-drop-overlay" role="status"
        className="pointer-events-none absolute inset-3 z-[60] flex items-center justify-center rounded-2xl border border-dashed border-primary/35 bg-background/85 p-6 backdrop-blur-sm animate-in fade-in duration-150 motion-reduce:animate-none">
        <div className="flex max-w-xs flex-col items-center gap-3 text-center">
          <Paperclip aria-hidden className="h-7 w-7 text-muted-foreground" strokeWidth={1.5} />
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-foreground">{t('input.dropFiles')}</p>
            <p className="text-xs leading-5 text-muted-foreground">{t('input.dropFilesHint')}</p>
          </div>
        </div>
      </div>}
      </div>

      <SessionHistoryPreviewModal confirmation={historyPreview.confirmation} onResolve={historyPreview.resolve} onMigrationStarted={refreshSessionMetadata} />
      <Dialog open={modelLibraryOpen} onOpenChange={setModelLibraryOpen}>
        <DialogContent wrapperClassName="z-[10050]" data-escape-layer aria-label={t('providerSelection.manageModels')}
          className="flex h-[min(90dvh,46rem)] w-[calc(100vw-1rem)] max-w-4xl flex-col overflow-hidden rounded-3xl p-4 sm:p-5">
          <DialogTitle>{t('providerSelection.manageModels')}</DialogTitle>
          <ModelLibraryPanel initialProvider={provider} providerModelCatalog={providerModelCatalog}
            actions={providerModelActions} onDone={() => setModelLibraryOpen(false)} />
        </DialogContent>
      </Dialog>
      <CommandResultModal
        payload={commandModalPayload}
        onClose={closeCommandModal}
        providerModelCatalog={providerModelCatalog}
        providerModelActions={providerModelActions}
        activeProvider={provider}
        activeProviderModel={currentProviderModel}
        savesPickOnSession={savesPickOnSession}
        onSelectProviderModel={selectProviderModel}
      />
      </QueuedMessageMotionProvider>
    </PermissionContext.Provider>
  );
}

export default React.memo(ChatInterface);
