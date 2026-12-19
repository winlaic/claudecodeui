import { useCallback } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';

import { usePendingInputs } from '@/modules/chat/hooks/usePendingInputs';
import { readDraftText, writeDraftText } from '@/shared/chatDrafts';
import { isChatImageAttachment } from '@/shared/utils';
import { restoreHistoryDraftAttachments } from '@/modules/chat/utils/historyDraftAttachments';
import type { ChatInputFailure, ChatInputOutcome, ChatMessage } from '@/shared/types';

/** Composer owns pending delivery separately from transcript history and restores only refused inputs. */
export function useChatInputDelivery({ draftScopeRef, inputValueRef, setInput, setAttachedFiles, addMessage, onFailure }: {
  draftScopeRef: MutableRefObject<string | null>;
  inputValueRef: MutableRefObject<string>;
  setInput: Dispatch<SetStateAction<string>>;
  setAttachedFiles: Dispatch<SetStateAction<File[]>>;
  addMessage: (message: ChatMessage, sessionId?: string) => void;
  onFailure?: (message: string) => void;
}) {
  const { pendingInputs, pendingInputsRef, updatePendingInputs } = usePendingInputs();
  const handleInputOutcome = useCallback((sessionId: string, messageId: string, outcome: ChatInputOutcome, error?: string, failure?: ChatInputFailure) => {
    const matches = (id: string) => messageId === id || messageId.startsWith(`${id}_`);
    const input = pendingInputsRef.current.find(candidate => candidate.sessionKey === sessionId && matches(candidate.messageId));
    if (!input) return;
    if (outcome === 'delivered') {
      updatePendingInputs(current => current.filter(candidate => candidate !== input));
      return;
    }
    if (outcome === 'accepted') {
      if (input.delivery === 'send') {
        updatePendingInputs(current => current.filter(candidate => candidate !== input));
        const attachments = input.uploadedAttachments as NonNullable<ChatMessage['files']>;
        addMessage({ id: `local_${input.messageId}`, type: 'user', content: input.content,
          timestamp: input.submittedAt ?? new Date(), images: attachments.filter(isChatImageAttachment),
          files: attachments.filter(file => !isChatImageAttachment(file)), replacesAnchorId: input.replacesAnchorId }, sessionId);
      } else updatePendingInputs(current => current.map(candidate => candidate === input ? { ...candidate, status: 'accepted' } : candidate));
      return;
    }
    if (outcome === 'unknown') {
      updatePendingInputs(current => current.map(candidate => candidate === input ? { ...candidate, status: 'unknown' } : candidate));
      if (error && draftScopeRef.current === sessionId) onFailure?.(error);
      return;
    }

    const threadId = (failure?.details as { threadId?: unknown } | undefined)?.threadId;
    if (failure?.code === 'CODEX_THREAD_WRITER_CONFLICT' && typeof threadId === 'string'
      && input.delivery === 'send' && !input.replacesAnchorId) {
      updatePendingInputs(current => current.map(candidate => candidate === input ? { ...candidate, status: 'blocked', writerThreadId: threadId } : candidate));
      return;
    }

    updatePendingInputs(current => current.filter(candidate => candidate !== input));
    const ownsDraft = draftScopeRef.current === sessionId;
    const existing = ownsDraft ? inputValueRef.current : readDraftText(sessionId);
    const restored = [input.content, existing].filter(part => part.length > 0).join('\n\n');
    writeDraftText(sessionId, restored);
    if (ownsDraft) {
      setInput(restored);
      inputValueRef.current = restored;
      setAttachedFiles(current => [...input.attachments, ...current.filter(file => !input.attachments.includes(file))]);
      onFailure?.(error || 'The message could not be submitted. Your draft has been preserved.');
    }
    // Browser File objects do not survive reload; uploaded descriptors do.
    if (input.attachments.length === 0 && input.uploadedAttachments.length > 0) {
      const files = input.uploadedAttachments as NonNullable<ChatMessage['files']>;
      void restoreHistoryDraftAttachments({ content: input.content, files }, sessionId).then(restoredFiles => {
        if (draftScopeRef.current === sessionId) setAttachedFiles(current => [...restoredFiles, ...current]);
      }).catch(restoreError => {
        if (draftScopeRef.current === sessionId) onFailure?.(restoreError instanceof Error ? restoreError.message : String(restoreError));
      });
    }
  }, [addMessage, draftScopeRef, inputValueRef, onFailure, pendingInputsRef, setAttachedFiles, setInput, updatePendingInputs]);
  return { pendingInputs, pendingInputsRef, updatePendingInputs, handleInputOutcome };
}
