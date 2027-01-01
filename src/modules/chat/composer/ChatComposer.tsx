import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ClipboardEvent,
  ComponentProps,
  FormEvent,
  MouseEvent,
  ReactNode,
  RefObject,
  TouchEvent,
} from 'react';
import { PaperclipIcon, MessageSquareIcon, SquareSlash, PencilIcon, Minimize2, X, Folder, File, ChevronRight } from 'lucide-react';

import { FailureNotice } from '@/shared/ui/FailureNotice';
import { useVoiceInput } from '@/modules/chat/hooks/useVoiceInput';
import { useVoiceAvailable } from '@/modules/chat/hooks/useVoiceAvailable';
import { useUiPreferences } from '@/shared/context/UiPreferencesContext';
import type { ComposerEditorHandle, ComposerEditorKeyEvent, AttachmentRejection, ComposerBackgroundContext, ComposerOperationError, ComposerQueueRow, NativeComposerControls, PendingChatInput, QueuedDraft, ScheduledMessage, SlashCommand,SessionActivity,PendingPermissionRequest,PermissionMode,ProviderModelOption,TranscriptComment } from '@/shared/types';
import {
  PromptInput,
  PromptInputHeader,
  PromptInputBody,
  PromptInputFooter,
  PromptInputTools,
  PromptInputButton,
} from '@/modules/chat/composer/PromptInput';
import { ComposerInputEditor } from '@/modules/chat/composer/editor/ComposerInputEditor';
import CommandMenu from '@/modules/chat/composer/CommandMenu';
import { ComposerGlassMaterial } from '@/modules/chat/composer/ComposerGlassMaterial';
import ComposerRunGlow from '@/modules/chat/composer/ComposerRunGlow';
import ComposerAttachment from '@/modules/chat/composer/ComposerAttachment';
import AttachmentRejectionNotice from '@/modules/chat/composer/AttachmentRejectionNotice';
import { ComposerOperationErrors } from '@/modules/chat/composer/ComposerOperationErrors';
import VoiceInputButton from '@/modules/chat/composer/VoiceInputButton';
import PermissionRequestsBanner from '@/modules/chat/composer/PermissionRequestsBanner';
import { getPermissionPanel } from '@/modules/chat/tools/configs/permissionPanelRegistry';
import TokenUsageSummary from '@/modules/chat/composer/TokenUsageSummary';
import { NativeQueueInputs } from '@/modules/chat/composer/NativeQueueInputs';
import { SubmissionQueue } from '@/modules/chat/composer/SubmissionQueue';
import QueuedMessageCard from '@/modules/chat/composer/QueuedMessageCard';
import PendingInputCard from '@/modules/chat/composer/PendingInputCard';
import { ScheduleMessagePopover } from '@/modules/chat/composer/ScheduleMessagePopover';
import { ScheduledMessageList } from '@/modules/chat/composer/ScheduledMessageList';
import ComposerModelMenu from '@/modules/chat/composer/ComposerModelMenu';
import { BackgroundActivityMenu } from '@/modules/chat/composer/BackgroundActivityMenu';
import ComposerSendControls from '@/modules/chat/composer/ComposerSendControls';
import { useCommandKeyboard } from '@/modules/chat/hooks/useCommandKeyboard';
import type { MentionableFile } from '@/modules/chat/hooks/useFileMentions';

// A stable empty default, so a composer with no pending inputs (every
// caller but the chat tab) does not get a new array each render.
const NO_PENDING_INPUTS: PendingChatInput[] = [];

type ChatComposerProps = {
  pendingPermissionRequests: PendingPermissionRequest[];
  handlePermissionDecision: (
    requestIds: string | string[],
    decision: { allow?: boolean; message?: string; rememberEntry?: string | null; updatedInput?: unknown },
  ) => void;
  handleGrantToolPermission: (suggestion: { entry: string; toolName: string }) => { success: boolean };
  activity: SessionActivity | null;
  /** Stable across text deltas so typing and streaming do not restart the rim animation. */
  activityKey?: string | null;
  isLoading: boolean;
  onAbortSession: () => void;
  /** Whether the viewed session can currently be interrupted; threaded to the send menu's Stop row, which otherwise looks actionable while `onAbortSession` already no-ops. Defaults to true so existing callers and tests, which never had a non-interruptible turn, keep working. */
  canAbortSession?: boolean;
  permissionMode: PermissionMode;
  pendingPermissionMode?: PermissionMode;
  availablePermissionModes: PermissionMode[];
  onSelectPermissionMode: (mode: PermissionMode) => void;
  providerLabel: string;
  effort: string;
  availableEffortOptions: NonNullable<ProviderModelOption['effort']>['values'];
  onSelectEffort: (effort: string) => void;
  model: string;
  availableModelOptions: ProviderModelOption[];
  onSelectModel: (model: string) => void;
  modelsLoading: boolean;
  onRefreshModels?: () => void | Promise<void>;
  onManageModels?: () => void;
  /** Failed permission saves are shown inside their menu, without a floating notice. */
  permissionModeError?: string | null;
  permissionControlsDisabled?: boolean;
  /** Native session settings and compaction use the same controls as the ordinary composer. */
  nativeControls?: NativeComposerControls;
  /** Keep receipt observation and the single error notice scoped to the current conversation. */
  operationScope?: string;
  /** Headless recovery observers share the native composer error host. */
  sessionOperations?: ReactNode;
  nativeQueue?: ComponentProps<typeof NativeQueueInputs>;
  /** Failed HTTP commands share the same error notice when no operation receipt is available. */
  actionError?: ComposerOperationError;
  onDismissActionError?: () => void;
  /** Native background tasks have one composer popover instead of a floating transcript strip. */
  backgroundContext?: ComposerBackgroundContext;
  showCodexUsage?: boolean;
  tokenBudget: Record<string, unknown> | null;
  slashCommandsCount: number;
  onToggleCommandMenu: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement> | MouseEvent<HTMLButtonElement> | TouchEvent<HTMLButtonElement>) => void;
  queuedDraft: QueuedDraft | null;
  /** Set while the composer is replacing an already-sent message. */
  isEditingSentMessage: boolean;
  onCancelEditMessage: () => void;
  /** Messages waiting to be sent to this session later. */
  scheduledMessages: ScheduledMessage[];
  scheduleBusy?: boolean;
  scheduleNotice?: ReactNode;
  onScheduleMessage: (scheduledFor: Date) => void;
  onCancelScheduledMessage: (id: string) => void;
  onEditQueuedDraft: () => void;
  onDeleteQueuedDraft: () => void;
  /** Handle send menu choices (queue, steer, side question, send). */
  onSendMenuChoice?: (choice: 'queue' | 'steer' | 'sideQuestion' | 'send') => void;
  /** False until the capability matrix has loaded, or for a provider it does not list; passed through to the send menu and the background-send dialog so neither offers a side question that would be refused. */
  supportsSideQuestions?: boolean;
  /** Whether the provider can take a message into a running turn; gates the send menu's Steer row the same way `supportsSideQuestions` gates its row. */
  supportsSteering?: boolean;
  /** Submitted inputs awaiting native acceptance or delivery, shown above the composer instead of in history. */
  pendingInputs?: PendingChatInput[];
  quotedSelection?: string;
  transcriptComments?: TranscriptComment[];
  onRemoveQuotedSelection?: () => void;
  onClearTranscriptComments?: () => void;
  /** Confirmed native writer recovery retries only the failed input, leaving newer drafts intact. */
  onRetryWriterConflict?: (input: PendingChatInput, token: string) => Promise<void>;
  onRetryPendingInput?: (input: PendingChatInput) => void;
  onDiscardPendingInput?: (input: PendingChatInput) => void;
  onRestorePendingInput?: (input: PendingChatInput) => void;
  attachedFiles: File[];
  onRemoveAttachment: (index: number) => void;
  /** Files the latest attach attempt refused (too large, or past the count limit), listed in a notice above the chips. */
  attachmentRejections: AttachmentRejection[];
  onDismissAttachmentRejections: () => void;
  showFileDropdown: boolean;
  isFileDropdownLoading: boolean;
  filteredFiles: MentionableFile[];
  selectedFileIndex: number;
  onSelectFile: (file: MentionableFile) => void;
  filteredCommands: SlashCommand[];
  selectedCommandIndex: number;
  onCommandSelect: (command: SlashCommand, index: number, isHover: boolean) => void;
  onCloseCommandMenu: () => void;
  isCommandMenuOpen: boolean;
  frequentCommands: SlashCommand[];
  getInputProps: (...args: unknown[]) => Record<string, unknown>;
  openAttachmentPicker: () => void;
  inputElementRef: RefObject<HTMLElement | null>;
  editorRef: RefObject<ComposerEditorHandle | null>;
  editorScope: string;
  mentionPaths: readonly string[];
  input: string;
  onVoiceTranscript?: (text: string, send?: boolean) => void;
  onEditorChange: (value: string, cursor: number) => void;
  onEditorCursorChange: (cursor: number) => void;
  onInputExpandedChange: (expanded: boolean) => void;
  onEditorKeyDown: (event: ComposerEditorKeyEvent) => void;
  onEditorPaste: (event: ClipboardEvent<HTMLElement>) => void;
  placeholder: string;
  isInputExpanded: boolean;
};

/**
 * Rendered by chat's ChatInterface as the whole input area: textarea, pending
 * attachments, queued message, permission banner, voice input and the
 * model/permission popovers that drive the next turn.
 */
export default function ChatComposer({
  pendingPermissionRequests,
  handlePermissionDecision,
  handleGrantToolPermission,
  activity,
  activityKey,
  isLoading,
  onAbortSession,
  canAbortSession = true,
  permissionMode,
  pendingPermissionMode,
  availablePermissionModes,
  onSelectPermissionMode,
  providerLabel,
  effort,
  availableEffortOptions,
  onSelectEffort,
  model,
  availableModelOptions,
  onSelectModel,
  modelsLoading,
  onRefreshModels,
  onManageModels,
  permissionModeError,
  permissionControlsDisabled,
  nativeControls,
  operationScope = 'new',
  sessionOperations,
  nativeQueue,
  actionError,
  onDismissActionError,
  backgroundContext,
  showCodexUsage,
  tokenBudget,
  slashCommandsCount,
  onToggleCommandMenu,
  onSubmit,
  queuedDraft,
  isEditingSentMessage,
  onCancelEditMessage,
  scheduledMessages,
  scheduleBusy,
  scheduleNotice,
  onScheduleMessage,
  onCancelScheduledMessage,
  onEditQueuedDraft,
  onDeleteQueuedDraft,
  onSendMenuChoice,
  supportsSideQuestions,
  supportsSteering = false,
  pendingInputs = NO_PENDING_INPUTS,
  quotedSelection = '',
  transcriptComments = [],
  onRemoveQuotedSelection,
  onClearTranscriptComments,
  onRetryWriterConflict,
  onRestorePendingInput,
  onRetryPendingInput,
  onDiscardPendingInput,
  attachedFiles,
  onRemoveAttachment,
  attachmentRejections,
  onDismissAttachmentRejections,
  showFileDropdown,
  isFileDropdownLoading,
  filteredFiles,
  selectedFileIndex,
  onSelectFile,
  filteredCommands,
  selectedCommandIndex,
  onCommandSelect,
  onCloseCommandMenu,
  isCommandMenuOpen,
  frequentCommands,
  getInputProps,
  openAttachmentPicker,
  inputElementRef,
  editorScope,
  mentionPaths,
  editorRef,
  input,
  onVoiceTranscript,
  onEditorChange,
  onEditorCursorChange,
  onInputExpandedChange,
  onEditorKeyDown,
  onEditorPaste,
  placeholder,
  isInputExpanded,
}: ChatComposerProps) {
  const { t } = useTranslation('chat');
  const fileDropdownRef = useRef<HTMLDivElement | null>(null);
  const commandTriggerRef = useRef<HTMLButtonElement | null>(null);
  const suspendCommandKeyboard = useCommandKeyboard(isCommandMenuOpen, editorScope, inputElementRef);
  const selectedFileRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const dropdown = fileDropdownRef.current;
    const selectedFile = selectedFileRef.current;
    if (!showFileDropdown || !dropdown || !selectedFile) {
      return;
    }

    const itemTop = selectedFile.offsetTop;
    const itemBottom = itemTop + selectedFile.offsetHeight;
    const visibleTop = dropdown.scrollTop;
    const visibleBottom = visibleTop + dropdown.clientHeight;

    if (itemTop < visibleTop) {
      dropdown.scrollTop = itemTop;
    } else if (itemBottom > visibleBottom) {
      dropdown.scrollTop = itemBottom - dropdown.clientHeight;
    }
  }, [selectedFileIndex, showFileDropdown]);

  // Voice state is hosted here (not in the mic button) so the main Send button can stop
  // recording and send the transcript in one tap, the way the mic button drops it in the box.
  const voiceAvailable = useVoiceAvailable();
  // Keep permission guidance readable until dismissed or the next recording starts.
  const [voiceError, setVoiceError] = useState<{ title: string; details?: unknown; scope?: string } | null>(null);
  const handleVoiceError = useCallback((title: string, details?: unknown) => {
    setVoiceError({ title, details, scope: operationScope });
  }, [operationScope]);
  const noopTranscript = useCallback(() => {}, []);
  const { state: voiceState, toggle: voiceToggle, stop: voiceStop } = useVoiceInput(
    onVoiceTranscript ?? noopTranscript,
    handleVoiceError,
  );
  const isRecording = voiceState === 'recording';
  const isTranscribing = voiceState === 'transcribing';

  // Detect if an interactive panel that takes the person's answer is active:
  // a question from the agent, or an MCP server's request for input.
  const interactiveRequests = pendingPermissionRequests.filter(request => getPermissionPanel(request.toolName));
  const hasQuestionPanel = interactiveRequests.length > 0;

  // Awaiting an answer pauses both indicators. Background tasks retain their separate icon.
  const { composerRunGlow } = useUiPreferences();
  const hasPendingPermissions = pendingPermissionRequests.length > 0;
  const isAgentWorking = isLoading && !hasPendingPermissions;

  const hasAnyInput = Boolean(input.trim() || attachedFiles.length > 0 || transcriptComments.length > 0);
  const canQueueDraft = isLoading && hasAnyInput;
  const canSteerDraft = canQueueDraft && supportsSteering && !input.trimStart().startsWith('/');
  const queueHead = pendingInputs.find(input => input.status !== 'accepted');
  const localRows: ComposerQueueRow[] = pendingInputs.map(input => ({
    id: input.messageId,
    keepVisible: input === queueHead && input.status !== 'queued',
    card: <PendingInputCard input={input} providerLabel={providerLabel}
      canSubmit={input === queueHead} onRetryInput={input.status === 'queued' ? undefined : onRetryPendingInput}
      onRetryWriterConflict={onRetryWriterConflict} onRestoreInput={onRestorePendingInput} onDiscardInput={onDiscardPendingInput} />,
  }));
  if (queuedDraft && !localRows.some(row => row.id === queuedDraft.clientId)) localRows.push({
    id: queuedDraft.clientId ?? 'local-draft',
    card: <QueuedMessageCard transitionId={queuedDraft.clientId} content={queuedDraft.content}
      attachmentCount={queuedDraft.uploadedAttachments?.length ?? queuedDraft.attachments.length}
      onEdit={onEditQueuedDraft} onDelete={onDeleteQueuedDraft} />,
  });
  return (
    <div className="chat-composer-shell relative flex-shrink-0 px-4 pb-3 pt-0 sm:pb-4 md:pb-6">
      {interactiveRequests.length > 0 && (
        <div className="mx-auto mb-3 chat-content-width">
          <PermissionRequestsBanner
            pendingPermissionRequests={interactiveRequests}
            providerLabel={providerLabel}
            handlePermissionDecision={handlePermissionDecision}
            handleGrantToolPermission={handleGrantToolPermission}
          />
        </div>
      )}

      {voiceError && voiceError.scope === operationScope && <div className="chat-content-width mx-auto mb-2">
        <FailureNotice compact title={voiceError.title} details={voiceError.details} onDismiss={() => setVoiceError(null)} />
      </div>}
      {scheduleNotice && <div className="chat-content-width mx-auto mb-2">{scheduleNotice}</div>}
      <ScheduledMessageList
        busy={scheduleBusy}
        scheduledMessages={scheduledMessages}
        onCancel={onCancelScheduledMessage}
      />

      <ComposerOperationErrors key={operationScope} error={nativeControls?.error} onDismissError={nativeControls?.onDismissError}
        actionError={actionError} onDismissActionError={onDismissActionError}>
        {sessionOperations}
        {nativeQueue
          ? <NativeQueueInputs {...nativeQueue} localRows={localRows} />
          : <SubmissionQueue rows={localRows} />}
      </ComposerOperationErrors>

      {isEditingSentMessage && (
        <div className="mx-auto mb-2 flex chat-content-width items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-foreground">
          <PencilIcon className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="min-w-0 flex-1">
            {t('composer.editing.title')}
            {' — '}
            <span className="text-muted-foreground">{t('composer.editing.filesNotReverted')}</span>
          </span>
          <button
            type="button"
            onClick={onCancelEditMessage}
            className="shrink-0 rounded-md px-2 py-1 font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {t('composer.editing.cancel')}
          </button>
        </div>
      )}

      {/* The question panel replaces the input, but how to answer often depends on
          how much context is left, so the token usage stays reachable below it. */}
      {hasQuestionPanel && (
        <div className="mx-auto flex chat-content-width justify-end" style={{ container: 'composer-tools / inline-size' }}>
          <TokenUsageSummary usage={tokenBudget} codex={showCodexUsage} running={isLoading} />
        </div>
      )}

      {!hasQuestionPanel && <div className="composer-input-frame relative z-0 mx-auto chat-content-width">
        {showFileDropdown && (isFileDropdownLoading || filteredFiles.length > 0) && (
          <div
            ref={fileDropdownRef}
            className="absolute bottom-full left-0 right-0 z-50 mb-2 max-h-48 overflow-y-auto rounded-xl border border-border/50 bg-card/95 shadow-lg backdrop-blur-md"
          >
            {isFileDropdownLoading && <div className="px-4 py-3 text-sm text-muted-foreground">{t('input.browsingMentionFolder')}</div>}
            {filteredFiles.map((file, index) => (
              <div
                key={file.path}
                ref={index === selectedFileIndex ? selectedFileRef : undefined}
                className={`cursor-pointer touch-manipulation border-b border-border/30 px-4 py-3 last:border-b-0 ${
                  index === selectedFileIndex
                    ? 'bg-primary/8 text-primary'
                    : 'text-foreground hover:bg-accent/50'
                }`}
                onMouseDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onSelectFile(file);
                }}
              >
                <div className="flex min-w-0 items-center gap-2">
                  {file.type === 'directory' ? <Folder className="h-4 w-4 shrink-0 text-muted-foreground" /> : <File className="h-4 w-4 shrink-0 text-muted-foreground" />}
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{file.name}</span>
                  {file.type === 'directory' && <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />}
                </div>
                <div className="truncate pl-6 font-mono text-xs text-muted-foreground">{file.path}</div>
              </div>
            ))}
            {!isFileDropdownLoading && !filteredFiles.length && <div className="px-4 py-3 text-sm text-muted-foreground">{t('input.noMentionFiles')}</div>}
          </div>
        )}

        <CommandMenu
          triggerRef={commandTriggerRef}
          commands={filteredCommands}
          selectedIndex={selectedCommandIndex}
          onSelect={onCommandSelect}
          onClose={onCloseCommandMenu}
          isOpen={isCommandMenuOpen}
          frequentCommands={frequentCommands}
        />

        <PromptInput
          onSubmit={onSubmit as (event: FormEvent<HTMLFormElement>) => void}
          status={isLoading ? 'streaming' : 'ready'}
          className={isInputExpanded ? 'chat-input-expanded' : ''}
        >
          <PromptInputFooter className="composer-top-toolbar">
            <PromptInputTools className="composer-top-toolbar-tools min-w-0">
              <TokenUsageSummary usage={tokenBudget} codex={showCodexUsage} running={isLoading} />
              {nativeControls && <PromptInputButton
                tooltip={{ content: t('nativeCommands.compact') }}
                aria-label={t('nativeCommands.compact')}
                disabled={isLoading || !nativeControls.canCompact}
                onClick={nativeControls.onCompact}
              ><Minimize2 /></PromptInputButton>}
              <PromptInputButton
                tooltip={{ content: t('input.showAllCommands') }}
                ref={commandTriggerRef}
                aria-label={t('input.showAllCommands')}
                aria-haspopup="listbox"
                aria-expanded={isCommandMenuOpen}
                onPointerDown={(event) => {
                  if (editorRef.current?.isFocused()) {
                    event.preventDefault();
                  }
                }}
                onMouseDown={(event) => { if (editorRef.current?.isFocused()) event.preventDefault(); }}
                onClick={() => { suspendCommandKeyboard(); onToggleCommandMenu(); }}
                className="relative"
              >
                <SquareSlash />
                {slashCommandsCount > 0 && <span data-glass-halo="off" className="composer-count-badge">{slashCommandsCount}</span>}
              </PromptInputButton>
              {backgroundContext && <BackgroundActivityMenu key={backgroundContext.sessionId ?? 'new'} context={backgroundContext} />}
              <ScheduleMessagePopover
                disabled={scheduleBusy || !input.trim()}
                onSchedule={onScheduleMessage}
              />
            </PromptInputTools>
          </PromptInputFooter>
          <div className="composer-editor-surface">
          <ComposerGlassMaterial showRunLight={isAgentWorking && !composerRunGlow} activityKey={activityKey} />
          <ComposerRunGlow active={isAgentWorking} enabled={composerRunGlow} />
          {(attachmentRejections.length > 0 || attachedFiles.length > 0 || quotedSelection || transcriptComments.length > 0) && (
            <PromptInputHeader className="flex flex-col gap-2">
              {(quotedSelection || transcriptComments.length > 0) && <div className="flex flex-wrap gap-2">
                {quotedSelection && <div className="relative max-w-full rounded-xl bg-muted/55 px-3 py-2 pr-8 text-xs text-muted-foreground"><span className="line-clamp-3 whitespace-pre-wrap">{quotedSelection}</span><button type="button" aria-label={t('transcriptSelection.removeQuote')} onClick={onRemoveQuotedSelection} className="absolute right-1.5 top-1.5 rounded-md p-1 hover:bg-background"><X className="h-3.5 w-3.5" /></button></div>}
                {transcriptComments.length > 0 && <div className="flex items-center gap-1.5 rounded-xl bg-primary/8 py-1.5 pl-2.5 pr-1.5 text-xs text-primary"><MessageSquareIcon className="h-3.5 w-3.5" />{t('transcriptSelection.commentCount', { count: transcriptComments.length })}<button type="button" aria-label={t('transcriptSelection.clearComments')} title={t('transcriptSelection.clearComments')} onClick={onClearTranscriptComments} className="ml-1 rounded-md p-1 hover:bg-primary/10"><X className="h-3.5 w-3.5" /></button></div>}
              </div>}
              <AttachmentRejectionNotice
                rejections={attachmentRejections}
                onDismiss={onDismissAttachmentRejections}
              />
              {attachedFiles.length > 0 && (
                <div className="rounded-xl bg-muted/40 p-2">
                  <div className="flex flex-wrap gap-2">
                    {attachedFiles.map((file, index) => (
                      <ComposerAttachment
                        key={`${file.name}-${file.lastModified}-${index}`}
                        file={file}
                        onRemove={() => onRemoveAttachment(index)}
                      />
                    ))}
                  </div>
                </div>
              )}
            </PromptInputHeader>
          )}

          <input {...getInputProps()} />
          <div className="composer-input-layout" data-expanded={isInputExpanded}>
            <PromptInputButton
              data-slot="composer-attachment-trigger"
              onClick={openAttachmentPicker}
              aria-label={t('input.attachFiles')}
              title={t('input.attachFiles')}
              className="composer-attachment-trigger"
            ><PaperclipIcon /></PromptInputButton>
            <PromptInputBody className="composer-input-body">
              <ComposerInputEditor key={editorScope} ref={editorRef} value={input} scope={editorScope} elementRef={inputElementRef}
                autoFocus={isEditingSentMessage} layoutExpanded={isInputExpanded}
                mentionPaths={mentionPaths} onChange={onEditorChange} onCursorChange={onEditorCursorChange}
                onKeyDown={onEditorKeyDown} onPaste={onEditorPaste} onExpandedChange={onInputExpandedChange}
                placeholder={placeholder} />
            </PromptInputBody>
            <div data-slot="composer-input-trailing" className="composer-input-trailing">
              <ComposerModelMenu
                effort={effort}
                effortOptions={availableEffortOptions}
                onSelectEffort={onSelectEffort}
                model={model}
                modelOptions={availableModelOptions}
                onSelectModel={onSelectModel}
                modelsLoading={modelsLoading}
                onRefreshModels={onRefreshModels}
                onManageModels={onManageModels}
                permissionMode={permissionMode}
                pendingPermissionMode={pendingPermissionMode}
                permissionModeError={permissionModeError}
                availablePermissionModes={availablePermissionModes}
                onSelectPermissionMode={onSelectPermissionMode}
                permissionControlsDisabled={permissionControlsDisabled}
                providerLabel={providerLabel}
                nativeControls={nativeControls}
              />
              {onVoiceTranscript && voiceAvailable && <VoiceInputButton state={voiceState} onToggle={() => { setVoiceError(null); voiceToggle(); }} />}
              <ComposerSendControls
                state={isTranscribing ? 'transcribing' : isRecording ? 'recording' : isLoading ? 'responding' : activity?.background ? 'background' : 'idle'}
                hasInput={hasAnyInput}
                hasText={Boolean(input.trim() || transcriptComments.length > 0)}
                canSteer={canSteerDraft}
                canAbortSession={canAbortSession}
                supportsSideQuestions={supportsSideQuestions}
                onSubmit={onSubmit}
                onAbortSession={onAbortSession}
                onStopRecording={() => voiceStop({ send: true })}
                onSelect={(choice) => {
                  if (choice === 'stop') { onAbortSession(); return; }
                  onSendMenuChoice?.(choice);
                }}
              />
            </div>
          </div>
        </div>
      </PromptInput>
      </div>}
    </div>
  );
}
