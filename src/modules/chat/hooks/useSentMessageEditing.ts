import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from 'react';

import { restoreHistoryDraftAttachments } from '@/modules/chat/utils/historyDraftAttachments';
import type { ComposerEditorHandle, ChatMessage, SessionRestoredInput } from '@/shared/types';

type EditingArgs = { sessionId: string | null; inputRef: MutableRefObject<string>; attachments: File[];
  setInput: Dispatch<SetStateAction<string>>; setAttachments: Dispatch<SetStateAction<File[]>>;
  editorRef: RefObject<Pick<ComposerEditorHandle, 'focus'> | null>; reportError: (message: ChatMessage) => void };

/** Composer delegates sent-input restoration and edit cancellation to this hook, keeping attachment loading outside send orchestration. */
export function useSentMessageEditing({ sessionId, inputRef, attachments, setInput, setAttachments, editorRef, reportError }: EditingArgs) {
  // The edit anchor is scoped to its session so navigation cannot turn another chat's next send into an edit.
  const [editing, setEditing] = useState<{ sessionId: string | null; anchorId: string | null }>({ sessionId, anchorId: null });
  if (editing.sessionId !== sessionId) setEditing({ sessionId, anchorId: null });
  const latest = useRef({ sessionId, attachments });
  useLayoutEffect(() => { latest.current = { sessionId, attachments }; }, [sessionId, attachments]);
  const priorDraft = useRef<{ text: string; attachments: File[] } | null>(null);
  const loadRevision = useRef(0);
  useLayoutEffect(() => { loadRevision.current++; priorDraft.current = null; }, [sessionId]);
  const setEditingAnchorId = useCallback<Dispatch<SetStateAction<string | null>>>((next) => {
    setEditing((previous) => {
      // Completion from another session may clear its own edit, but cannot reassign the open session's anchor.
      if (previous && previous.sessionId !== sessionId && (next === null || typeof next === 'function')) return previous;
      const anchor = typeof next === 'function' ? next(previous?.anchorId ?? null) : next;
      return { sessionId, anchorId: anchor };
    });
  }, [sessionId]);
  const beginEditMessage = useCallback((message: ChatMessage) => {
    if (!message.transcriptAnchorId || !sessionId) return;
    const revision = ++loadRevision.current;
    const draft = { text: inputRef.current, attachments: latest.current.attachments };
    const input: SessionRestoredInput = { content: message.content ?? '', images: message.images, files: message.files,
      attachmentSource: message.nativeItemId && message.turnId ? { type: 'message', itemId: message.nativeItemId, turnId: message.turnId } : undefined };
    void restoreHistoryDraftAttachments(input, sessionId).then((files) => {
      if (latest.current.sessionId !== sessionId || revision !== loadRevision.current) return;
      if (inputRef.current !== draft.text || latest.current.attachments !== draft.attachments) throw new Error('The draft changed while loading attachments. Start editing again.');
      priorDraft.current = draft;
      setAttachments(files); setInput(input.content); inputRef.current = input.content;
      setEditingAnchorId(message.transcriptAnchorId!); editorRef.current?.focus();
    }).catch((error) => reportError({ type: 'error', content: error instanceof Error ? error.message : String(error), timestamp: new Date() }));
  }, [sessionId, inputRef, setInput, setAttachments, setEditingAnchorId, editorRef, reportError]);
  const cancelEditMessage = useCallback(() => {
    loadRevision.current++; setEditingAnchorId(null);
    const previous = priorDraft.current; priorDraft.current = null;
    setInput(previous?.text ?? ''); inputRef.current = previous?.text ?? ''; setAttachments(previous?.attachments ?? []);
  }, [setEditingAnchorId, setInput, inputRef, setAttachments]);
  return { editingAnchorId: editing?.sessionId === sessionId ? editing.anchorId : null, setEditingAnchorId, beginEditMessage, cancelEditMessage };
}
