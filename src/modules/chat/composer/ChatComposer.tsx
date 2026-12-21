import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ClipboardEvent,
  FormEvent,
  MouseEvent,
  ReactNode,
  RefObject,
  TouchEvent,
} from 'react';
import { EraserIcon, PaperclipIcon, MessageSquareIcon, SquareSlash, PencilIcon, Minimize2, X } from 'lucide-react';

import { useVoiceInput } from '@/modules/chat/hooks/useVoiceInput';
import { useVoiceAvailable } from '@/modules/chat/hooks/useVoiceAvailable';
import type { ComposerEditorHandle, ComposerEditorKeyEvent, AttachmentRejection, ComposerBackgroundContext, ComposerOperationError, NativeComposerControls, PendingChatInput, QueuedDraft, ScheduledMessage, SlashCommand,SessionActivity,PendingPermissionRequest,PermissionMode,ProviderModelOption,TranscriptComment } from '@/shared/types';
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
import ComposerRunGlow from '@/modules/chat/composer/ComposerRunGlow';
import ComposerAttachment from '@/modules/chat/composer/ComposerAttachment';
import AttachmentRejectionNotice from '@/modules/chat/composer/AttachmentRejectionNotice';
import { ComposerOperationErrors } from '@/modules/chat/composer/ComposerOperationErrors';
import VoiceInputButton from '@/modules/chat/composer/VoiceInputButton';
import PermissionRequestsBanner from '@/modules/chat/composer/PermissionRequestsBanner';
import { getPermissionPanel } from '@/modules/chat/tools/configs/permissionPanelRegistry';
import TokenUsageSummary from '@/modules/chat/composer/TokenUsageSummary';
import QueuedMessageCard from '@/modules/chat/composer/QueuedMessageCard';
import PendingInputCard from '@/modules/chat/composer/PendingInputCard';
import { ScheduleMessagePopover } from '@/modules/chat/composer/ScheduleMessagePopover';
import { ScheduledMessageList } from '@/modules/chat/composer/ScheduledMessageList';
import ComposerModelMenu from '@/modules/chat/composer/ComposerModelMenu';
import ComposerPermissionMenu from '@/modules/chat/composer/ComposerPermissionMenu';
import ComposerConversationModeMenu from '@/modules/chat/composer/ComposerConversationModeMenu';
import { BackgroundActivityMenu } from '@/modules/chat/composer/BackgroundActivityMenu';
import ComposerSendControls from '@/modules/chat/composer/ComposerSendControls';

type MentionableFile = {
  name: string;
  path: string;
};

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
  isLoading: boolean;
  onAbortSession: () => void;
  /** Whether the viewed session can currently be interrupted; threaded to the send menu's Stop row, which otherwise looks actionable while `onAbortSession` already no-ops. Defaults to true so existing callers and tests, which never had a non-interruptible turn, keep working. */
  canAbortSession?: boolean;
  permissionMode: PermissionMode;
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
  onManageModels?: () => void;
  /** A confirmed future-turn change, or a failed save, shown briefly above the input. */
  permissionModeNotice?: string | null;
  permissionControlsDisabled?: boolean;
  /** Native session settings and compaction use the same controls as the ordinary composer. */
  nativeControls?: NativeComposerControls;
  /** Keep receipt observation and the single error notice scoped to the current conversation. */
  operationScope?: string;
  /** Headless session recovery and real queued inputs share the native composer presentation. */
  sessionOperations?: ReactNode;
  /** Failed HTTP commands share the same error notice when no operation receipt is available. */
  actionError?: ComposerOperationError;
  onDismissActionError?: () => void;
  /** Native background tasks have one composer popover instead of a floating transcript strip. */
  backgroundContext?: ComposerBackgroundContext;
  tokenBudget: Record<string, unknown> | null;
  onShowTokenUsage: () => void;
  /** Clears the session's context; absent when the session cannot be cleared. */
  onClearContext?: () => void;
  slashCommandsCount: number;
  onToggleCommandMenu: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement> | MouseEvent<HTMLButtonElement> | TouchEvent<HTMLButtonElement>) => void;
  queuedDraft: QueuedDraft | null;
  /** Set while the composer is replacing an already-sent message. */
  isEditingSentMessage: boolean;
  onCancelEditMessage: () => void;
  /** Messages waiting to be sent to this session later. */
  scheduledMessages: ScheduledMessage[];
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
  sendByCtrlEnter?: boolean;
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
  isLoading,
  onAbortSession,
  canAbortSession = true,
  permissionMode,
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
  onManageModels,
  permissionModeNotice,
  permissionControlsDisabled,
  nativeControls,
  operationScope = 'new',
  sessionOperations,
  actionError,
  onDismissActionError,
  backgroundContext,
  tokenBudget,
  onClearContext,
  onShowTokenUsage,
  slashCommandsCount,
  onToggleCommandMenu,
  onSubmit,
  queuedDraft,
  isEditingSentMessage,
  onCancelEditMessage,
  scheduledMessages,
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
  sendByCtrlEnter,
}: ChatComposerProps) {
  const { t } = useTranslation('chat');
  const fileDropdownRef = useRef<HTMLDivElement | null>(null);
  const commandTriggerRef = useRef<HTMLButtonElement | null>(null);
  const selectedFileRef = useRef<HTMLDivElement | null>(null);
  const commandMenuPosition = useMemo(() => {
    if (!isCommandMenuOpen) {
      return { top: 0, left: 16, bottom: 90 };
    }
    const textareaRect = editorRef.current?.getBounds();
    return {
      top: textareaRect ? Math.max(16, textareaRect.top - 316) : 0,
      left: textareaRect ? textareaRect.left : 16,
      bottom: textareaRect ? window.innerHeight - textareaRect.top + 8 : 90,
    };
  }, [isCommandMenuOpen, editorRef]);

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
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const voiceErrorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleVoiceError = useCallback((msg: string) => {
    setVoiceError(msg);
    if (voiceErrorTimer.current) clearTimeout(voiceErrorTimer.current);
    voiceErrorTimer.current = setTimeout(() => setVoiceError(null), 4000);
  }, []);
  useEffect(() => () => {
    if (voiceErrorTimer.current) clearTimeout(voiceErrorTimer.current);
  }, []);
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

  // Awaiting an answer pauses the running glow; background tasks retain their separate icon.
  const hasPendingPermissions = pendingPermissionRequests.length > 0;
  const isAgentWorking = isLoading && !hasPendingPermissions;

  const hasQueuedDraft = Boolean(queuedDraft);
  const hasAnyInput = Boolean(input.trim() || attachedFiles.length > 0 || transcriptComments.length > 0);
  const canQueueDraft = isLoading && hasAnyInput;
  const canSteerDraft = canQueueDraft && supportsSteering && !input.trimStart().startsWith('/');
  // The empty input should describe the same default action as typing a message.
  const submitHint = isLoading && supportsSteering && !input.trimStart().startsWith('/')
    ? t(sendByCtrlEnter ? 'input.hintText.ctrlEnterSteer' : 'input.hintText.steer')
    : isLoading
    ? hasQueuedDraft
      ? t('input.hintText.appendQueued', { defaultValue: 'Enter to add to the queued message' })
      : t('input.hintText.queue', { defaultValue: 'Enter to queue your next message' })
    : sendByCtrlEnter
      ? t('input.hintText.ctrlEnter')
      : t('input.hintText.enter');
  return (
    <div className="chat-composer-shell relative flex-shrink-0 px-2 pb-2 pt-0 sm:px-4 sm:pb-4 md:px-4 md:pb-6">
      {permissionModeNotice && <div role="status"
        className="pointer-events-none absolute bottom-full right-3 z-[110] mb-2 max-w-[min(22rem,calc(100vw-2rem))] rounded-xl border border-border/60 bg-popover/95 px-3 py-2 text-xs leading-5 text-popover-foreground shadow-lg backdrop-blur-xl animate-in fade-in slide-in-from-bottom-1 motion-reduce:animate-none">
        {permissionModeNotice}
      </div>}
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

      <ScheduledMessageList
        scheduledMessages={scheduledMessages}
        onCancel={onCancelScheduledMessage}
      />

      <ComposerOperationErrors key={operationScope} error={nativeControls?.error} onDismissError={nativeControls?.onDismissError}
        actionError={actionError} onDismissActionError={onDismissActionError}>{sessionOperations}</ComposerOperationErrors>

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

      {pendingInputs.map((input) => (
        <PendingInputCard key={input.messageId} input={input} providerLabel={providerLabel}
          canSubmit={pendingInputs.find(candidate => candidate.status !== 'accepted')?.messageId === input.messageId}
          onRetryWriterConflict={onRetryWriterConflict} onRestoreInput={onRestorePendingInput} onRetryInput={onRetryPendingInput} onDiscardInput={onDiscardPendingInput} />
      ))}

      {queuedDraft && (
        <QueuedMessageCard
          transitionId={queuedDraft.clientId}
          content={queuedDraft.content}
          attachmentCount={
            queuedDraft.uploadedAttachments?.length ?? queuedDraft.attachments.length
          }
          onEdit={onEditQueuedDraft}
          onDelete={onDeleteQueuedDraft}
        />
      )}

      {/* The question panel replaces the input, but how to answer often depends on
          how much context is left, so the token usage stays reachable below it. */}
      {hasQuestionPanel && (
        <div className="mx-auto flex chat-content-width justify-end">
          <TokenUsageSummary usage={tokenBudget} onClick={onShowTokenUsage} />
        </div>
      )}

      {!hasQuestionPanel && <div className="composer-input-frame relative z-0 mx-auto chat-content-width">
        <ComposerRunGlow active={isAgentWorking} />
        {showFileDropdown && filteredFiles.length > 0 && (
          <div
            ref={fileDropdownRef}
            className="absolute bottom-full left-0 right-0 z-50 mb-2 max-h-48 overflow-y-auto rounded-xl border border-border/50 bg-card/95 shadow-lg backdrop-blur-md"
          >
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
                <div className="text-sm font-medium">{file.name}</div>
                <div className="font-mono text-xs text-muted-foreground">{file.path}</div>
              </div>
            ))}
          </div>
        )}

        <CommandMenu
          triggerRef={commandTriggerRef}
          commands={filteredCommands}
          selectedIndex={selectedCommandIndex}
          onSelect={onCommandSelect}
          onClose={onCloseCommandMenu}
          position={commandMenuPosition}
          isOpen={isCommandMenuOpen}
          frequentCommands={frequentCommands}
        />

        <PromptInput
          onSubmit={onSubmit as (event: FormEvent<HTMLFormElement>) => void}
          status={isLoading ? 'streaming' : 'ready'}
          className={isInputExpanded ? 'chat-input-expanded' : ''}
        >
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

          <PromptInputBody>
            <ComposerInputEditor key={editorScope} ref={editorRef} value={input} scope={editorScope} elementRef={inputElementRef}
              autoFocus={isEditingSentMessage}
              mentionPaths={mentionPaths} onChange={onEditorChange} onCursorChange={onEditorCursorChange}
              onKeyDown={onEditorKeyDown} onPaste={onEditorPaste} onExpandedChange={onInputExpandedChange}
              placeholder={`${placeholder} ${submitHint}`} />
        </PromptInputBody>

        <PromptInputFooter className="flex-wrap">
          <PromptInputTools className="min-w-0">
            <PromptInputButton
              tooltip={{ content: t('input.attachFiles') }}
              onClick={openAttachmentPicker}
              aria-label={t('input.attachFiles')}
            >
              <PaperclipIcon />
            </PromptInputButton>

            {onVoiceTranscript && voiceAvailable && (
              <VoiceInputButton state={voiceState} onToggle={voiceToggle} errorMsg={voiceError} />
            )}

            <TokenUsageSummary usage={tokenBudget} onClick={onShowTokenUsage} />

            {onClearContext && (
              <PromptInputButton
                tooltip={{ content: t('misc.clearContext') }}
                onClick={onClearContext}
                // A running turn is still writing to the context being cleared.
                disabled={isLoading}
                aria-label={t('misc.clearContext')}
              >
                <EraserIcon />
              </PromptInputButton>
            )}

            <PromptInputButton
              tooltip={{ content: t('input.showAllCommands') }}
              ref={commandTriggerRef}
              aria-label={t('input.showAllCommands')}
              aria-haspopup="listbox"
              aria-expanded={isCommandMenuOpen}
              onClick={onToggleCommandMenu}
              className="relative"
            >
              <SquareSlash />
              {slashCommandsCount > 0 && (
                <span
                  className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground"
                >
                  {slashCommandsCount}
                </span>
              )}
            </PromptInputButton>

            {nativeControls && <PromptInputButton
              tooltip={{ content: t('nativeCommands.compact') }}
              aria-label={t('nativeCommands.compact')}
              disabled={isLoading || !nativeControls.canCompact}
              onClick={nativeControls.onCompact}
            ><Minimize2 /></PromptInputButton>}
            {backgroundContext && <BackgroundActivityMenu key={backgroundContext.sessionId ?? 'new'} context={backgroundContext} />}
          </PromptInputTools>

          <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1.5">
            <ScheduleMessagePopover
              disabled={!input.trim() && !quotedSelection.trim() && transcriptComments.length === 0}
              onSchedule={onScheduleMessage}
            />

            <ComposerModelMenu
              effort={effort}
              effortOptions={availableEffortOptions}
              onSelectEffort={onSelectEffort}
              model={model}
              modelOptions={availableModelOptions}
              onSelectModel={onSelectModel}
              modelsLoading={modelsLoading}
              onManageModels={onManageModels}
              nativeControls={nativeControls}
            />

            {nativeControls && <ComposerConversationModeMenu
              mode={nativeControls.settings.mode}
              status={nativeControls.settingsStatus}
              error={nativeControls.settingsReadError}
              onSelectMode={nativeControls.onSelectMode}
              disabled={nativeControls.settingsDisabled}
            />}

            <ComposerPermissionMenu
              permissionMode={permissionMode}
              permissionModes={availablePermissionModes}
              disabled={permissionControlsDisabled}
              onSelectPermissionMode={onSelectPermissionMode}
              providerLabel={providerLabel}
            />

            <ComposerSendControls
              state={isTranscribing ? 'transcribing' : isRecording ? 'recording' : isLoading ? 'responding' : activity?.background ? 'background' : 'idle'}
              hasInput={hasAnyInput}
              hasText={Boolean(input.trim() || transcriptComments.length > 0)}
              canSteer={canSteerDraft}
              canAbortSession={canAbortSession}
              supportsSideQuestions={supportsSideQuestions}
              supportsSteering={supportsSteering}
              sendByCtrlEnter={sendByCtrlEnter}
              onSubmit={onSubmit}
              onAbortSession={onAbortSession}
              onStopRecording={() => voiceStop({ send: true })}
              onSelect={(choice) => {
                if (choice === 'stop') { onAbortSession(); return; }
                onSendMenuChoice?.(choice);
              }}
            />
          </div>

        </PromptInputFooter>
      </PromptInput>
      </div>}
    </div>
  );
}
