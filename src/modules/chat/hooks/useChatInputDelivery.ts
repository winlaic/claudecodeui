import { useCallback, useRef } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';

import { usePendingInputs } from '@/modules/chat/hooks/usePendingInputs';
import { readDraftText, writeDraftText } from '@/shared/chatDrafts';
import { isChatImageAttachment } from '@/shared/utils';
import { restoreHistoryDraftAttachments } from '@/modules/chat/utils/historyDraftAttachments';
import type { ChatInputFailure, ChatInputOutcome, ChatMessage, PendingChatInput, SessionRestoredInput } from '@/shared/types';

/** Composer retains a FIFO of unsent inputs; failures stay in place until explicitly retried or withdrawn. */
export function useChatInputDelivery({ draftScopeRef, inputValueRef, setInput, setAttachedFiles, addMessage, beforeRemove }: {
  draftScopeRef: MutableRefObject<string | null>;
  inputValueRef: MutableRefObject<string>;
  setInput: Dispatch<SetStateAction<string>>;
  setAttachedFiles: Dispatch<SetStateAction<File[]>>;
  addMessage: (message: ChatMessage, sessionId?: string) => void;
  onFailure?: (message: string) => void;
  beforeRemove?: (input: PendingChatInput) => Promise<void>;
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
        const attachments = input.uploadedAttachments as NonNullable<ChatMessage['files']>;
        // Keep the pending card until the accepted bubble has been written to the session.
        addMessage({ id: `local_${input.messageId}`, type: 'user', content: input.content,
          timestamp: new Date(), images: attachments.filter(isChatImageAttachment),
          files: attachments.filter(file => !isChatImageAttachment(file)), replacesAnchorId: input.replacesAnchorId }, sessionId);
        updatePendingInputs(current => current.filter(candidate => candidate !== input));
      } else updatePendingInputs(current => current.map(candidate => candidate === input ? { ...candidate, status: 'accepted' } : candidate));
      return;
    }
    const threadId = (failure?.details as { threadId?: unknown } | undefined)?.threadId;
    updatePendingInputs(current => current.map(candidate => candidate === input ? { ...candidate,
      status: outcome === 'unknown' ? 'unknown' : 'failed', error: error ?? input.error,
      failure: failure?.code ? failure : input.failure,
      writerThreadId: failure?.code === 'CODEX_THREAD_WRITER_CONFLICT' && typeof threadId === 'string' ? threadId : input.writerThreadId,
    } : candidate));
  }, [addMessage, pendingInputsRef, updatePendingInputs]);
  // Serialize attachment restoration so rapid withdrawals append in click order, even after reload.
  const restorations = useRef(Promise.resolve());
  const serializeRestoration = useCallback((restore: () => Promise<void>) => {
    const task = restorations.current.then(restore);
    restorations.current = task.catch(() => {});
    return task;
  }, []);
  const restorePendingInput = useCallback((input: PendingChatInput): Promise<void> => {
    const current = pendingInputsRef.current.find(candidate => candidate.sessionKey === input.sessionKey && candidate.messageId === input.messageId);
    if (!current || !['queued', 'failed', 'blocked'].includes(current.status)) return Promise.resolve();
    updatePendingInputs(inputs => inputs.map(candidate => candidate === current ? { ...candidate, status: 'restoring' } : candidate));
    const restore = async () => {
      try {
        const files = current.attachments.length ? current.attachments : await restoreHistoryDraftAttachments(current.restoration ?? { files: current.uploadedAttachments as NonNullable<ChatMessage['files']>, content: current.content }, current.sessionKey);
        // A session switch during hydration leaves the card intact, including its attachment references.
        if (draftScopeRef.current !== current.sessionKey && files.length) throw new Error('Return to this conversation before restoring its attachments.');
        await beforeRemove?.(current);
        const ownsDraft = draftScopeRef.current === current.sessionKey;
        const existing = ownsDraft ? inputValueRef.current : readDraftText(current.sessionKey);
        const restored = [existing, current.content].filter(part => part.length > 0).join('\n\n');
        writeDraftText(current.sessionKey, restored);
        if (ownsDraft) {
          inputValueRef.current = restored;
          setInput(restored);
          setAttachedFiles(previous => [...previous, ...files]);
        }
        updatePendingInputs(inputs => inputs.filter(candidate => candidate.sessionKey !== current.sessionKey || candidate.messageId !== current.messageId));
      } catch (error) {
        updatePendingInputs(inputs => inputs.map(candidate => candidate.sessionKey === current.sessionKey && candidate.messageId === current.messageId
          ? { ...candidate, status: 'failed', error: error instanceof Error ? error.message : String(error) } : candidate));
      }
    };
    return serializeRestoration(restore);
  }, [beforeRemove, draftScopeRef, inputValueRef, pendingInputsRef, serializeRestoration, setAttachedFiles, setInput, updatePendingInputs]);
  const discardPendingInput = useCallback(async (input: PendingChatInput) => {
    const current = pendingInputsRef.current.find(candidate => candidate.sessionKey === input.sessionKey && candidate.messageId === input.messageId);
    if (!current || !['queued', 'failed', 'blocked'].includes(current.status)) return;
    updatePendingInputs(inputs => inputs.map(candidate => candidate === current ? { ...candidate, status: 'discarding' } : candidate));
    try {
      await beforeRemove?.(current);
      updatePendingInputs(inputs => inputs.filter(candidate => candidate.messageId !== input.messageId || candidate.sessionKey !== input.sessionKey));
    } catch (error) {
      updatePendingInputs(inputs => inputs.map(candidate => candidate.messageId === input.messageId && candidate.sessionKey === input.sessionKey
        ? { ...candidate, status: 'failed', error: error instanceof Error ? error.message : String(error) } : candidate));
    }
  }, [beforeRemove, pendingInputsRef, updatePendingInputs]);
  const retainRestoredInput = useCallback((sessionId: string, restoration: SessionRestoredInput, attachments: File[]) => {
    updatePendingInputs(inputs => [...inputs, { messageId: crypto.randomUUID(), sessionKey: sessionId, delivery: 'send',
      content: restoration.content, attachments, uploadedAttachments: [...(restoration.images ?? []), ...(restoration.files ?? [])], restoration,
      status: 'failed', error: 'The conversation changed during withdrawal. Your message and attachments are preserved here.' }]);
  }, [updatePendingInputs]);
  return { pendingInputs, pendingInputsRef, updatePendingInputs, handleInputOutcome, restorePendingInput, discardPendingInput, serializeRestoration, retainRestoredInput };
}
