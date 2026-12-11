import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import { Button } from '@/shared/ui';
import { hasSessionOperationError } from '@/shared/utils';
import { useComposerOperationError } from '@/modules/chat/hooks/useComposerOperationError';
import { NativeQueuedInputEditModal } from '@/modules/chat/modals/NativeQueuedInputEditModal';
import QueuedMessageCard from '@/modules/chat/composer/QueuedMessageCard';
import type { useNativeQueue } from '@/modules/chat/hooks/useNativeQueue';
import type { ComposerOperationError, SessionQueueOperation, SessionRestoredInput } from '@/shared/types';

type QueueProps = { sessionId: string; queue: ReturnType<typeof useNativeQueue>; writable?: boolean; canStart?: boolean; onRestore: (input: SessionRestoredInput) => Promise<void> };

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
export function NativeQueueInputs({ sessionId, queue, onRestore, writable = true, canStart = true }: QueueProps) {
  const { t } = useTranslation('chat');
  // An explicit edit uses a dialog while the persisted queued input remains visible in its native card.
  const [editingId, setEditingId] = useState<string | null>(null);
  const { error, refresh } = queue;
  const entries = queue.data?.queuedInputs ?? [];
  const pending = queue.data?.operations.filter((operation) => hasSessionOperationError(operation, undefined, true)) ?? [];
  const issue = useMemo<ComposerOperationError | null>(() => error ? { id: JSON.stringify(['queue-read', sessionId, error]),
    title: t('operationError.queue'), message: error,
    actions: <Button size="sm" variant="outline" onClick={() => void refresh()}>{t('nativeQueue.retry')}</Button> } : null, [error, refresh, sessionId, t]);
  useComposerOperationError(`queue-read:${sessionId}`, issue);
  const entryToEdit = entries.find((entry) => entry.id === editingId);
  return <>
    {pending.map((operation) => <QueueOperationError key={operation.operationId} sessionId={sessionId} operation={operation} queue={queue} onRestore={onRestore} />)}
    {(entries.length > 0 || queue.intent || queue.data?.legacyDraft) && <div className="max-h-64 overflow-y-auto">
      {queue.data?.legacyDraft && <QueuedMessageCard content={queue.data.legacyDraft.content} description={t('nativeQueue.legacy')}
        onEdit={() => void queue.act(() => onRestore(queue.data!.legacyDraft!))} actions={<Button size="sm" variant="ghost" disabled={!writable}
          onClick={() => void queue.act(async () => { await readApiJson(await api.sessionQueue.importLegacy(sessionId)); })}>{t('nativeQueue.importLegacy')}</Button>} />}
      {entries.map((entry, index) => <QueuedMessageCard key={entry.id} content={entry.input.content}
        description={!writable ? t('nativeQueue.readOnly') : canStart ? t('nativeQueue.readyToStart') : undefined}
        attachmentCount={(entry.input.images?.length ?? 0) + (entry.input.files?.length ?? 0)}
        onEdit={writable ? () => setEditingId(entry.id) : undefined}
        onDelete={writable ? () => void queue.act(() => queue.change({ operationId: crypto.randomUUID(), kind: 'remove', queuedInputId: entry.id })) : undefined}
        actions={<>
          <Button size="sm" variant="ghost" disabled={!writable || index === 0} onClick={() => void queue.act(async () => {
            const ids = entries.map((input) => input.id); [ids[index - 1], ids[index]] = [ids[index], ids[index - 1]];
            await queue.change({ operationId: crypto.randomUUID(), kind: 'reorder', queuedInputIds: ids });
          })}>{t('nativeQueue.moveUp')}</Button>
          <Button size="sm" variant="ghost" onClick={() => void queue.act(() => onRestore(entry.input))}>{t('nativeQueue.copyToInput')}</Button>
          <Button size="sm" variant="ghost" disabled={!writable || !canStart} onClick={() => void queue.act(async () => { await readApiJson(await api.sessionQueue.start(sessionId, crypto.randomUUID(), entry.id)); })}>{t('nativeQueue.start')}</Button>
        </>} />)}
      {queue.intent && <QueuedMessageCard content={queue.intent.input.content} description={t('nativeQueue.pending')}
        onEdit={() => void queue.act(() => onRestore(queue.intent!.input))}
        onDelete={() => void queue.act(async () => { if (await queue.cancelIntent()) { await onRestore(queue.intent!.input); queue.clearIntent(); } })}
        actions={<Button size="sm" variant="ghost" onClick={() => void queue.act(() => queue.change(queue.intent!))}>{t('nativeQueue.retry')}</Button>} />}
    </div>}
    {entryToEdit && <NativeQueuedInputEditModal key={entryToEdit.id} input={entryToEdit.input} writable={writable}
      onClose={() => setEditingId(null)} onSave={async (content) => {
        await queue.change({ operationId: crypto.randomUUID(), kind: 'update', queuedInputId: entryToEdit.id,
          input: { ...entryToEdit.input, content } }); setEditingId(null);
      }} />}
  </>;
}
