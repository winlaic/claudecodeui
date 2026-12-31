import { useTranslation } from 'react-i18next';
import { memo, useCallback, useMemo } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';

import type { ChatMessage, Project, ProjectSession, LLMProvider, ProviderModelActions, ProviderModelsDefinition, TranscriptComment, TranscriptScrollController } from '@/shared/types';
import { groupTurnAgents } from '@/modules/chat/utils/agentGroups';
import { getIntrinsicMessageKey } from '@/modules/chat/utils/messageKeys';
import { groupConsecutiveTools, isToolGroupItem } from '@/modules/chat/utils/toolGrouping';
import { useLazyRowObserver } from '@/modules/chat/hooks/useLazyRowObserver';
import { hasVisibleText } from '@/shared/utils';
import { TranscriptImageGallery } from '@/modules/chat/transcript/TranscriptImageGallery';
import { TranscriptScrollBoundary } from '@/modules/chat/transcript/TranscriptScrollBoundary';
import { useTranscriptScrollGestures } from '@/modules/chat/hooks/useTranscriptScrollGestures';
import LazyMessageRow from '@/modules/chat/transcript/LazyMessageRow';
import MessageComponent from '@/modules/chat/transcript/MessageComponent';
import ProviderSelectionEmptyState from '@/modules/chat/transcript/ProviderSelectionEmptyState';
import ToolGroupContainer from '@/modules/chat/transcript/ToolGroupContainer';
import HistoryLoadingStatus from '@/modules/chat/transcript/HistoryLoadingStatus';
import ChatExportMenu from '@/modules/chat/transcript/ChatExportMenu';
import { TranscriptSelectionTools } from '@/modules/chat/transcript/TranscriptSelectionTools';

/**
 * How many of the newest rows mount with real content on the first commit,
 * before the lazy-row observer has had a chance to report what is actually
 * near the viewport. Covers a bit more than one screen of typical rows.
 */
const INITIAL_MOUNTED_TAIL_ROWS = 30;

type ChatMessagesPaneProps = {
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  scrollController: TranscriptScrollController;
  isActive: boolean;
  /** Requests older history on explicit upward input, including when the current page is not scrollable. */
  onUserScrollUp: () => void;
  /** Bind viewport scrolls during the DOM commit so the first visible frame already accepts reading input. */
  onViewportScroll: () => void;
  isLoadingSessionMessages: boolean;
  /** A failed history read is distinct from an empty conversation and keeps its retry action in view. */
  sessionLoadError?: string | null;
  onRetrySessionLoad?: () => void;
  /** True while the viewed session has an active provider run in flight. */
  isProcessing?: boolean;
  chatMessages: ChatMessage[];
  selectedSession: ProjectSession | null;
  currentSessionId: string | null;
  provider: LLMProvider;
  setProvider: (provider: LLMProvider) => void;
  editorRef: RefObject<{ focus(): void } | null>;
  providerModels: Record<LLMProvider, string>;
  setProviderModel: (provider: LLMProvider, model: string) => void;
  providerModelCatalog: Partial<Record<LLMProvider, ProviderModelsDefinition>>;
  providerModelActions: ProviderModelActions;
  providerModelsLoading: boolean;
  tasksEnabled: boolean;
  isTaskMasterInstalled: boolean | null;
  onShowAllTasks?: (() => void) | null;
  setInput: Dispatch<SetStateAction<string>>;
  /** The overlay displays pending history only when the physical scroll boundary is reached. */
  isLoadingMoreMessages: boolean;
  hasMoreMessages: boolean;
  visibleMessageCount: number;
  visibleMessages: ChatMessage[];
  loadEarlierMessages: () => void;
  createDiff: any;
  onFileOpen?: (filePath: string, diffInfo?: unknown) => void;
  onShowSettings?: () => void;
  onGrantToolPermission: (suggestion: { entry: string; toolName: string }) => { success: boolean };
  showRawParameters?: boolean;
  showThinking?: boolean;
  selectedProject: Project;
  /** Loads an already-sent message back into the composer; absent when the provider cannot re-run from a point. */
  onRevertFromMessage?: (message: ChatMessage) => void;
  onEditMessage?: (message: ChatMessage) => void;
  /** Branches the conversation into a new session ending at a message. */
  onForkFromMessage?: (message: ChatMessage) => void;
  /** Extends the current transcript only when gallery navigation reaches earlier history. */
  loadImageHistoryPage?: (container: HTMLDivElement) => Promise<boolean>;
  /** Fetches the whole transcript for an export, which otherwise only sees the loaded page. */
  onLoadFullTranscript?: () => Promise<ChatMessage[]>;
  onQuoteSelected?: (quote: string) => void;
  onCommentAdded?: (comment: TranscriptComment) => void;
  onCommentRemoved?: (id: string) => void;
  anchoredMessageKeys?: string[];
  annotationsResetKey?: number;
  quoteActive?: boolean;
};

/**
 * Keys for the rows inside a collapsed tool group. They only have to be unique
 * among that group's own rows (ToolGroupContainer disambiguates repeats), so
 * they do not depend on the pane's per-render key map — and being a module
 * function, the prop keeps its identity, which is what lets
 * memo(ToolGroupContainer) skip a group on a stream tick that did not touch it.
 */
const getGroupedMessageKey = (message: ChatMessage): string =>
  getIntrinsicMessageKey(message) ?? 'message-generated';

/** Auxiliary invocations sit closer to their neighbours within an assistant turn. */
function getRowSpacing(message: ChatMessage, previous: ChatMessage | null): string | undefined {
  if (message.sideQuestion && message.type === 'assistant') return '!mt-0';
  if (!previous || message.type === 'user' || previous.type === 'user' || message.sideQuestion || previous.sideQuestion) return undefined;
  const alongsideToolActivity = [message, previous].some(row => row.isToolUse || row.isThinking);
  return alongsideToolActivity ? '!mt-1.5' : undefined;
}

/**
 * Rendered by chat's ChatInterface as the scrolling transcript: the message
 * list and tool groups, the export menu, the provider empty state and the
 * load-all-history overlay.
 */
function ChatMessagesPane({
  scrollContainerRef,
  scrollController,
  isActive,
  onUserScrollUp,
  onViewportScroll,
  isLoadingSessionMessages,
  sessionLoadError,
  onRetrySessionLoad,
  isProcessing = false,
  chatMessages,
  selectedSession,
  currentSessionId,
  provider,
  setProvider,
  editorRef,
  providerModels,
  setProviderModel,
  providerModelCatalog,
  providerModelActions,
  providerModelsLoading,
  tasksEnabled,
  isTaskMasterInstalled,
  onShowAllTasks,
  setInput,
  isLoadingMoreMessages,
  hasMoreMessages,
  visibleMessageCount,
  visibleMessages,
  loadEarlierMessages,
  createDiff,
  onEditMessage,
  onRevertFromMessage,
  onForkFromMessage,
  onLoadFullTranscript,
  loadImageHistoryPage,
  onQuoteSelected,
  onCommentAdded,
  onCommentRemoved,
  anchoredMessageKeys = [],
  annotationsResetKey = 0,
  quoteActive = false,
  onFileOpen,
  onShowSettings,
  onGrantToolPermission,
  showRawParameters,
  showThinking,
  selectedProject,
}: ChatMessagesPaneProps) {
  const { t } = useTranslation('chat');
  const scrollGestures = useTranscriptScrollGestures(onUserScrollUp, scrollController.touchInput);
  const lazyRows = useLazyRowObserver(scrollContainerRef);
  const viewKey = `${selectedProject.projectId}:${selectedSession?.id ?? currentSessionId ?? 'new'}`;
  const restorationId = scrollController.restorationTarget(viewKey)?.messageId;
  const handleRowLayout = useCallback(() => scrollController.afterCommit(null, viewKey), [scrollController, viewKey]);
  const collapsedVisibleMessages = useMemo(() => {
    const collapsed: ChatMessage[] = [];
    for (const message of visibleMessages) {
      // Invisible stream placeholders must not replace the last real summary.
      if (message.isThinking && !hasVisibleText(message.content)) continue;
      const previous = collapsed[collapsed.length - 1];
      if (message.isThinking && previous?.isThinking) {
        // Consecutive provider summaries describe one thinking phase. Keep the
        // newest summary so the transcript stays compact while it updates.
        collapsed[collapsed.length - 1] = message;
      } else {
        collapsed.push(message);
      }
    }
    return groupTurnAgents(collapsed);
  }, [visibleMessages]);
  const groupedVisibleMessages = useMemo(
    () => groupConsecutiveTools(collapsedVisibleMessages, Boolean(showThinking)),
    [collapsedVisibleMessages, showThinking],
  );
  const restorationIndex = restorationId ? groupedVisibleMessages.findIndex(item =>
    (isToolGroupItem(item) ? item.messages : [item]).some(message => message.id === restorationId || message.renderId === restorationId)) : -1;
  const latestVisibleMessage = collapsedVisibleMessages[collapsedVisibleMessages.length - 1];

  // Stable, deterministic keys for the messages rendered this pass.
  //
  // A server refresh can replace source records with equivalent new objects, so
  // object identity is not a durable React key across pagination or hydration.
  // Deriving keys from this render's ordered messages (intrinsic key,
  // disambiguated by occurrence index on collision) preserves existing DOM
  // nodes and component state when older history is prepended.
  const messageKeyMap = useMemo(() => {
    const keys = new WeakMap<ChatMessage, string>();
    const occurrences = new Map<string, number>();
    const assign = (message: ChatMessage) => {
      const intrinsicKey = getIntrinsicMessageKey(message) ?? 'message-generated';
      const seen = occurrences.get(intrinsicKey) ?? 0;
      occurrences.set(intrinsicKey, seen + 1);
      keys.set(message, seen === 0 ? intrinsicKey : `${intrinsicKey}__${seen}`);
    };
    for (const item of groupedVisibleMessages) {
      if (isToolGroupItem(item)) {
        item.messages.forEach(assign);
      } else {
        assign(item);
      }
    }
    return keys;
  }, [groupedVisibleMessages]);

  const getMessageKey = useCallback(
    (message: ChatMessage) =>
      messageKeyMap.get(message) ?? getIntrinsicMessageKey(message) ?? 'message-generated',
    [messageKeyMap],
  );

  const getImageRows = useCallback(() => {
    const rows = new Map<string, ChatMessage>();
    for (const item of groupedVisibleMessages) {
      if (!isToolGroupItem(item) && item.images?.length && (item.type === 'user' || item.isTaskNotification)) {
        rows.set(getMessageKey(item), item);
      }
    }
    return rows;
  }, [getMessageKey, groupedVisibleMessages]);

  return (
    <TranscriptImageGallery containerRef={scrollContainerRef} viewKey={viewKey} active={isActive}
      loadPage={hasMoreMessages || chatMessages.length > visibleMessageCount ? loadImageHistoryPage : undefined}
      loadingPage={isLoadingMoreMessages}
      projectId={selectedProject.projectId} navigateTo={scrollController.navigateTo} getImageRows={getImageRows}>
    <TranscriptScrollBoundary controller={scrollController} containerRef={scrollContainerRef}
      viewKey={viewKey}
      active={isActive} ready={!isLoadingSessionMessages && chatMessages.length > 0}>
    <div className="relative flex min-h-0 flex-1 flex-col">
    <div
      ref={scrollContainerRef}
      // The application owns both prepend and dynamic-size compensation in this container.
      style={{ overflowAnchor: 'none', scrollBehavior: 'auto', visibility: isLoadingSessionMessages && chatMessages.length > 0 ? 'hidden' : undefined }}
      onScroll={onViewportScroll}
      {...scrollGestures}
      onClickCapture={event => {
        const toggle = (event.target as Element).closest<HTMLElement>('[aria-expanded],summary');
        const header = toggle?.closest<HTMLElement>('.transcript-disclosure-header');
        if (header && event.currentTarget.contains(header)) scrollController.preserveDisclosure(header,
          toggle?.tagName === 'SUMMARY' ? Boolean(toggle.parentElement?.hasAttribute('open')) : toggle?.getAttribute('aria-expanded') === 'true');
      }}
      className="scroll-overlay-viewport scroll-overlay-scrollbar chat-messages-pane relative flex min-h-0 flex-1 flex-col touch-pan-y overflow-y-auto overflow-x-hidden overscroll-y-contain pt-3 sm:pt-4 pb-3 sm:pb-4"
    >
      <div className="scroll-overlay-top-reserve" aria-hidden />
      {chatMessages.length > 0 && (
        <div className="pointer-events-none sticky right-4 top-[calc(var(--scroll-overlay-top-height,0px)+0.75rem)] z-10 mb-2 flex min-h-8 shrink-0 items-center justify-end gap-2 sm:px-4">
          <div className="pointer-events-auto">
            <ChatExportMenu
              messages={chatMessages}
              sessionTitle={selectedSession?.summary || selectedSession?.title}
              provider={provider}
              selectedProject={selectedProject}
              createDiff={createDiff}
              onLoadFullTranscript={onLoadFullTranscript}
            />
          </div>
        </div>
      )}
      <div className={`chat-content-width mx-auto w-full shrink-0 space-y-3 px-2 sm:space-y-4 sm:px-4 ${chatMessages.length > 0 ? 'mt-auto' : 'my-auto'}`}>
      {sessionLoadError && <div role="alert" className="rounded-xl border border-destructive/20 bg-destructive/5 p-4 text-sm">
        <p className="font-medium">{t('session.loading.failed')}</p>
        <p className="mt-1 break-words text-xs text-muted-foreground">{sessionLoadError}</p>
        {onRetrySessionLoad && <button type="button" disabled={isLoadingSessionMessages} onClick={onRetrySessionLoad} className="mt-3 rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50">{t('session.loading.retry')}</button>}
      </div>}
      {sessionLoadError && chatMessages.length === 0 ? null : (isLoadingSessionMessages || isProcessing) && chatMessages.length === 0 ? (
        <div className="mt-8 text-center text-gray-500 dark:text-gray-400">
          <div className="flex items-center justify-center space-x-2">
            <div className="h-4 w-4 animate-spin rounded-full border-b-2 border-gray-400" />
            <p>{t('session.loading.sessionMessages')}</p>
          </div>
        </div>
      ) : chatMessages.length === 0 ? (
        <ProviderSelectionEmptyState
          selectedSession={selectedSession}
          currentSessionId={currentSessionId}
          provider={provider}
          setProvider={setProvider}
          editorRef={editorRef}
          providerModels={providerModels}
          setProviderModel={setProviderModel}
          providerModelCatalog={providerModelCatalog}
          providerModelActions={providerModelActions}
          providerModelsLoading={providerModelsLoading}
          tasksEnabled={tasksEnabled}
          isTaskMasterInstalled={isTaskMasterInstalled}
          onShowAllTasks={onShowAllTasks}
          setInput={setInput}
        />
      ) : (
        <>
          {/* Legacy message count indicator (for non-paginated view) */}
          {!hasMoreMessages && chatMessages.length > visibleMessageCount && (
            <div className="border-b border-gray-200 py-2 text-center text-sm text-gray-500 dark:border-gray-700 dark:text-gray-400">
              {t('session.messages.showingLast', { count: visibleMessageCount, total: chatMessages.length })} |
              <button className="ml-1 text-blue-600 underline hover:text-blue-700" onClick={loadEarlierMessages}>
                {t('session.messages.loadEarlier')}
              </button>
            </div>
          )}

          {(() => {
            let prevMessage: ChatMessage | null = null;
            const rowCount = groupedVisibleMessages.length;

            return groupedVisibleMessages.map((item, index) => {
              // Rows near the tail mount their content on first commit so the
              // initial scroll-to-bottom measures real heights; older rows
              // start as placeholders and mount when scrolled toward.
              const initiallyNearViewport = index >= rowCount - INITIAL_MOUNTED_TAIL_ROWS;
              // Mount the restored viewport before paint, then let the observer take over at its new position.
              const restoringViewport = restorationIndex >= 0 && Math.abs(index - restorationIndex) < INITIAL_MOUNTED_TAIL_ROWS;

              if (isToolGroupItem(item)) {
                const groupPrevMessage = prevMessage;
                prevMessage = item.messages[item.messages.length - 1] || prevMessage;

                return (
                  <LazyMessageRow
                    key={`tool-group-${getMessageKey(item.messages[0])}`}
                    scrollKey={`tool-group-${getMessageKey(item.messages[0])}`}
                    messageIds={item.messages.flatMap((message) => [message.renderId, message.id, message.nativeItemId].filter((id): id is string => Boolean(id)))}
                    lazyRows={lazyRows}
                    onContentLayout={handleRowLayout}
                    timestamp={item.timestamp}
                    initiallyNearViewport={initiallyNearViewport}
                    className={getRowSpacing(item.messages[0], groupPrevMessage)}
                    restoringReadingPosition={restoringViewport || anchoredMessageKeys.includes(`tool-group-${getMessageKey(item.messages[0])}`)}
                  >
                    <ToolGroupContainer
                      group={item}
                      prevMessage={groupPrevMessage}
                      createDiff={createDiff}
                      getMessageKey={getGroupedMessageKey}
                      onFileOpen={onFileOpen}
                      onShowSettings={onShowSettings}
                      onGrantToolPermission={onGrantToolPermission}
                      showRawParameters={showRawParameters}
                      showThinking={showThinking}
                      selectedProject={selectedProject}
                      provider={provider}
                    />
                  </LazyMessageRow>
                );
              }

              const messagePrevMessage = prevMessage;
              prevMessage = item;

              return (
                <LazyMessageRow
                  key={getMessageKey(item)}
                  scrollKey={getMessageKey(item)}
                  messageIds={[item.renderId, item.id, item.nativeItemId].filter((id): id is string => Boolean(id))}
                  readingContent={!item.isToolUse}
                  lazyRows={lazyRows}
                  onContentLayout={handleRowLayout}
                  timestamp={item.timestamp}
                  initiallyNearViewport={initiallyNearViewport}
                  // A side question's answer is the bottom half of the aside
                  // its question row starts, so the list's gap goes.
                  className={getRowSpacing(item, messagePrevMessage)}
                  restoringReadingPosition={restoringViewport || anchoredMessageKeys.includes(getMessageKey(item))}
                >
                  <MessageComponent
                    message={item}
                    prevMessage={messagePrevMessage}
                    createDiff={createDiff}
                    onFileOpen={onFileOpen}
                    onShowSettings={onShowSettings}
                    onGrantToolPermission={onGrantToolPermission}
                    showRawParameters={showRawParameters}
                    showThinking={showThinking}
                    isThinkingStreaming={Boolean(isProcessing && item.isThinking && item === latestVisibleMessage)}
                    selectedProject={selectedProject}
                    provider={provider}
                    onRevertFromMessage={onRevertFromMessage}
                    onEditMessage={onEditMessage}
                    onForkFromMessage={onForkFromMessage}
                  />
                </LazyMessageRow>
              );
            });
          })()}
        </>
      )}
      </div>
      <div className="scroll-overlay-reserve" aria-hidden />
    </div>
    {onQuoteSelected && onCommentAdded && onCommentRemoved && <TranscriptSelectionTools key={`${selectedSession?.id ?? currentSessionId ?? 'new'}:${annotationsResetKey}`} quoteActive={quoteActive} onQuote={onQuoteSelected} onComment={onCommentAdded} onRemoveComment={onCommentRemoved} />}
    {chatMessages.length > 0 && <HistoryLoadingStatus containerRef={scrollContainerRef} isLoading={isActive && isLoadingMoreMessages} />}
    </div>
    </TranscriptScrollBoundary>
    </TranscriptImageGallery>
  );
}

export default memo(ChatMessagesPane);
