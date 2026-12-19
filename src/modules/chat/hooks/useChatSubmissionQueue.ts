import { useCallback, useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';
import { useTranslation } from 'react-i18next';

import { ApiRequestError } from '@/shared/api';
import type { ChatInputFailure, ChatInputOutcome, MarkSessionProcessing, PendingChatInput } from '@/shared/types';

/** Composer submits only each session's queue head; an explicit failure or unknown receipt blocks later inputs. */
export function useChatSubmissionQueue({ pending, pendingRef, update, outcome, sendMessage, isConnected, submitQueued, onSessionProcessing, expectedTurnId }: {
  pending: PendingChatInput[];
  pendingRef: MutableRefObject<PendingChatInput[]>;
  update: (change: (inputs: PendingChatInput[]) => PendingChatInput[]) => void;
  outcome: (sessionId: string, messageId: string, outcome: ChatInputOutcome, error?: string, failure?: ChatInputFailure) => void;
  sendMessage: (frame: unknown) => void;
  isConnected: boolean;
  submitQueued: (input: PendingChatInput) => Promise<void>;
  onSessionProcessing?: MarkSessionProcessing;
  expectedTurnId?: string | null;
}) {
  const { t } = useTranslation('chat');
  const submit = useCallback((input: PendingChatInput) => {
    const head = pendingRef.current.find(candidate => candidate.sessionKey === input.sessionKey && candidate.status !== 'accepted');
    if (!head || head.restoration || head.messageId !== input.messageId || !['queued', 'failed', 'unknown', 'blocked'].includes(head.status)) return;
    if (!isConnected) { outcome(input.sessionKey, input.messageId, 'refused', t('input.queue.disconnected')); return; }
    update(inputs => inputs.map(candidate => candidate === head ? { ...candidate, status: 'sending', error: undefined } : candidate));
    const fail = (error: unknown) => outcome(head.sessionKey, head.messageId,
      error instanceof ApiRequestError && error.code === 'QUEUE_UNKNOWN' ? 'unknown' : 'refused',
      error instanceof Error ? error.message : String(error),
      error instanceof ApiRequestError ? { code: error.code, details: error.details } : undefined);
    try {
      if (head.delivery === 'queue') {
        void submitQueued(head).then(() => outcome(head.sessionKey, head.messageId, 'delivered'), fail);
        return;
      }
      // Unknown submissions query their original receipt; they must never become a second native write.
      if (head.status === 'unknown') {
        sendMessage({ type: 'chat.reconcile-input', sessionId: head.sessionKey, options: { messageId: head.messageId } });
        return;
      }
      const frame = head.frame ?? { type: head.delivery === 'send' ? 'chat.send' : 'chat.steer',
        sessionId: head.sessionKey, ...(head.delivery !== 'send' ? { messageId: head.messageId, expectedTurnId } : {}),
        content: head.wireContent ?? head.content, options: { ...head.options, messageId: head.messageId,
          attachments: head.uploadedAttachments, ...(head.writerThreadId ? { expectedThreadId: head.writerThreadId } : {}) } };
      sendMessage(frame);
      onSessionProcessing?.(head.sessionKey, { statusText: null, canInterrupt: true });
    } catch (error) { fail(error); }
  }, [expectedTurnId, isConnected, onSessionProcessing, outcome, pendingRef, sendMessage, submitQueued, t, update]);
  // A dropped socket cannot tell us whether its in-flight frame reached the backend.
  const connection = useRef(isConnected);
  useEffect(() => {
    if (connection.current && !isConnected) update(inputs => inputs.map(input => input.status === 'sending'
      ? { ...input, status: 'unknown', error: t('input.queue.unconfirmed') } : input));
    connection.current = isConnected;
  }, [isConnected, t, update]);
  useEffect(() => {
    const sessions = new Set<string>();
    for (const input of pendingRef.current) {
      if (input.status === 'accepted' || sessions.has(input.sessionKey)) continue;
      sessions.add(input.sessionKey);
      if (input.status === 'queued') submit(input);
    }
  }, [pending, pendingRef, submit]);
  return submit;
}
