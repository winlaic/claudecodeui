import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import { Button } from '@/shared/ui';
import { hasSessionOperationError } from '@/shared/utils';
import { useComposerOperationError } from '@/modules/chat/hooks/useComposerOperationError';
import { SubmissionQueue } from '@/modules/chat/composer/SubmissionQueue';
import PendingInputCard from '@/modules/chat/composer/PendingInputCard';
import QueuedMessageCard from '@/modules/chat/composer/QueuedMessageCard';
import type { useNativeQueue } from '@/modules/chat/hooks/useNativeQueue';
import type { ComposerOperationError, ComposerQueueRow, PendingChatInput, SessionQueueOperation, SessionRestoredInput } from '@/shared/types';

type QueueProps = {
  sessionId: string;
  queue: ReturnType<typeof useNativeQueue>;
  writable?: boolean;
  canStart?: boolean;
  pendingInputIds?: string[];
  localRows?: ComposerQueueRow[];
  onRestore: (input: SessionRestoredInput, beforeRestore?: () => Promise<void>) => Promise<void>;
};

function QueueOperationError({ sessionId, operation, queue, onRestore }: { sessionId: string; operation: SessionQueueOperation; queue: QueueProps['queue']; onRestore: QueueProps['onRestore'] }) {
  const { t } = useTranslation('chat');
  const { act } = queue;
  const issue = useMemo<ComposerOperationError>(() => {
    const uncertain = Boolean(operation.needsReconciliation || operation.status === 'unknown');
    return { id: JSON.stringify(['queue', operation.operationId, operation.status, operation.error]), title: t('operationError.queue'),
      message: operation.error ?? t(uncertain ? 'operationError.unconfirmed' : 'operationError.unknown'), dismissible: !uncertain,
      actions: <>
        {uncertain && <Button size="sm" variant="outline" onClick={() => void act(async () => { await readApiJson(await api.sessionQueue.reconcile(sessionId, operation.operationId)); })}>{t('historyOperation.reconcile')}</Button>}
        {operation.input && <Button size="sm" variant="outline" onClick={() => void act(() => onRestore(operation.input!))}>{t('historyOperation.restoreDraft')}</Button>}
      </> };
  }, [onRestore, operation, act, sessionId, t]);
  useComposerOperationError(`queue:${sessionId}:${operation.operationId}`, issue);
  return null;
}

/** ChatComposer renders actual pending inputs with its existing queued-message cards; queue receipts only publish failures. */
export function NativeQueueInputs({
  sessionId, queue, onRestore, writable = true, canStart = true,
  localRows = [], pendingInputIds = localRows.map(row => row.id),
}: QueueProps) {
  const { t } = useTranslation('chat');
  // Native removals and attachment restoration finish in the order the user clicked their cards.
  const actions = useRef(Promise.resolve());
  // Hide actions only on messages being changed; other withdrawals can join the serial action queue.
  const [working, setWorking] = useState<string[]>([]);
  const { error, refresh } = queue;
  const entries = queue.data?.queuedInputs ?? [];
  const pending = queue.data?.operations.filter((operation) => !pendingInputIds.includes(operation.clientId ?? '')
    && operation.operationId !== queue.intent?.operationId && !['add', 'start'].includes(operation.kind)
    && hasSessionOperationError(operation, undefined, true)) ?? [];
  const issue = useMemo<ComposerOperationError | null>(() => error ? { id: JSON.stringify(['queue-read', sessionId, error]),
    title: t('operationError.queue'), message: error,
    actions: <Button size="sm" variant="outline" onClick={() => void refresh()}>{t('nativeQueue.retry')}</Button> } : null, [error, refresh, sessionId, t]);
  useComposerOperationError(`queue-read:${sessionId}`, issue);
  const run = (id: string, action: () => Promise<void>) => {
    setWorking(current => [...current, id]);
    const task = actions.current.then(() => queue.act(action)).finally(() => setWorking(current => current.filter(candidate => candidate !== id)));
    actions.current = task.catch(() => {});
  };
  const start = async (input: PendingChatInput) => { await readApiJson(await api.sessionQueue.start(sessionId, crypto.randomUUID(), input.messageId)); await refresh(); };
  const intentOperation = queue.data?.operations.find(operation => operation.operationId === queue.intent?.operationId);
  const intentThread = (intentOperation?.errorDetails as { threadId?: string } | undefined)?.threadId;
  const intentInput: PendingChatInput | null = queue.intent && !pendingInputIds.includes(queue.intent.clientId) ? { messageId: queue.intent.clientId, sessionKey: sessionId, delivery: 'queue',
    content: queue.intent.input.content, attachments: [], uploadedAttachments: [...(queue.intent.input.images ?? []), ...(queue.intent.input.files ?? [])],
    status: working.includes(queue.intent.clientId) ? 'sending' : intentOperation?.status === 'failed' && !intentOperation.needsReconciliation ? 'failed' : 'unknown',
    error: intentOperation?.error, writerThreadId: intentOperation?.errorCode === 'CODEX_THREAD_WRITER_CONFLICT' ? intentThread : undefined } : null;
  const retryIntent = async () => {
    if (!intentInput) return;
    await queue.enqueue(sessionId, { clientId: intentInput.messageId, content: intentInput.content, attachments: [], uploadedAttachments: intentInput.uploadedAttachments });
  };
  const rows: ComposerQueueRow[] = [];
  if (queue.data?.legacyDraft) rows.push({
    id: 'legacy-draft',
    card: <QueuedMessageCard content={queue.data.legacyDraft.content} description={t('nativeQueue.legacy')}
      onEdit={() => void queue.act(() => onRestore(queue.data!.legacyDraft!, async () => { await readApiJson(await api.user.clearQueuedMessage(sessionId)); }))}
      onDelete={() => void queue.act(async () => { await readApiJson(await api.user.clearQueuedMessage(sessionId)); })}
      onImport={writable ? () => void queue.act(async () => { await readApiJson(await api.sessionQueue.importLegacy(sessionId)); }) : undefined}>
      <span className="submission-queue-note mt-1 max-w-sm text-xs text-muted-foreground">{t('nativeQueue.legacy')}</span>
    </QueuedMessageCard>,
  });
  entries.forEach((entry, index) => {
    // A queue snapshot can precede the submit receipt. Keep one bubble until ownership changes.
    if (pendingInputIds.includes(entry.clientId) || intentInput?.messageId === entry.clientId) return;
    const operation = queue.data?.operations.find(operation => operation.kind === 'start' && operation.queuedInputId === entry.id);
    const uncertain = operation?.status === 'unknown' || operation?.needsReconciliation;
    const failed = operation?.status === 'failed' || uncertain;
    const threadId = (operation?.errorDetails as { threadId?: string } | undefined)?.threadId;
    const input: PendingChatInput = { messageId: entry.id, sessionKey: sessionId, delivery: 'queue', content: entry.input.content,
      attachments: [], uploadedAttachments: [...(entry.input.images ?? []), ...(entry.input.files ?? [])],
      status: working.includes(entry.id) ? 'sending' : uncertain ? 'unknown' : failed ? 'failed' : 'queued', error: failed ? operation?.error : undefined,
      writerThreadId: operation?.errorCode === 'CODEX_THREAD_WRITER_CONFLICT' ? threadId : undefined };
    rows.push({
      id: entry.clientId || entry.id, keepVisible: index === 0 && input.status !== 'queued',
      card: <PendingInputCard input={input} transitionId={entry.clientId} providerLabel="Codex" isHead={index === 0} canSubmit={writable && index === 0 && (failed || canStart)}
        onRetryInput={() => run(entry.id, async () => {
          if (uncertain && operation) { await readApiJson(await api.sessionQueue.reconcile(sessionId, operation.operationId)); await refresh(); }
          else await start(input);
        })}
        onDiscardInput={writable ? () => run(entry.id, () => queue.change({ operationId: crypto.randomUUID(), kind: 'remove', queuedInputId: entry.id })) : undefined}
        onRestoreInput={writable ? () => { setWorking(current => [...current, entry.id]); void queue.act(async () => {
          // Delete only after attachment hydration, and append only after native deletion has succeeded.
          const restoration = { ...entry.input };
          const operationId = crypto.randomUUID();
          await onRestore(restoration, async () => {
            await queue.change({ operationId, kind: 'remove', queuedInputId: entry.id });
            restoration.attachmentSource = { type: 'queue-operation', operationId };
          });
        }).finally(() => setWorking(current => current.filter(id => id !== entry.id))); } : undefined}
        onRetryWriterConflict={async (_, token) => { await readApiJson(await api.sessionWriterRecovery.terminate(sessionId, token)); await start(input); }} />,
    });
  });
  if (queue.intent && intentInput) rows.push({
    id: intentInput.messageId, keepVisible: true,
    card: <PendingInputCard input={intentInput} providerLabel="Codex" isHead canSubmit={writable}
      onRetryInput={() => run(intentInput.messageId, retryIntent)}
      onDiscardInput={() => run(intentInput.messageId, async () => { if (await queue.cancelIntent()) queue.clearIntent(); else throw new Error(t('submissionQueue.waitForReceipt')); })}
      onRestoreInput={() => run(intentInput.messageId, async () => { await onRestore(queue.intent!.input, async () => {
        if (!(await queue.cancelIntent())) throw new Error(t('submissionQueue.waitForReceipt')); queue.clearIntent();
      }); })}
      onRetryWriterConflict={async (_, token) => { await readApiJson(await api.sessionWriterRecovery.terminate(sessionId, token)); await retryIntent(); }} />,
  });
  return <>
    {pending.map((operation) => <QueueOperationError key={operation.operationId} sessionId={sessionId} operation={operation} queue={queue} onRestore={onRestore} />)}
    <SubmissionQueue key={sessionId} rows={[...rows, ...localRows]} />
  </>;
}
