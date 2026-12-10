import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import { Button } from '@/shared/ui';
import type { useNativeQueue } from '@/modules/chat/hooks/useNativeQueue';
import type { SessionRestoredInput } from '@/shared/types';

/** ChatInterface displays authoritative pending inputs and receipt recovery without an application execution queue. */
export function NativeQueuePanel({ sessionId, queue, onRestore, writable = true, canStart = true }: { sessionId: string; queue: ReturnType<typeof useNativeQueue>; writable?: boolean; canStart?: boolean; onRestore: (input: SessionRestoredInput) => Promise<void> }) {
  const { t } = useTranslation('chat');
  // Editing retains a separate text draft until the native update is confirmed.
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const entries = queue.data?.queuedInputs ?? [];
  const pending = queue.data?.operations.filter((operation) => operation.status === 'unknown' || operation.status === 'submitting' || operation.needsReconciliation || operation.status === 'failed') ?? [];
  if (!entries.length && !pending.length && !queue.intent && !queue.error && !queue.data?.legacyDraft) return null;
  return <section className="mx-3 mb-2 rounded border p-3 text-sm" aria-label={t('nativeQueue.title')}>
    <p className="font-medium">{t('nativeQueue.title')} ({entries.length})</p>
    <p className="text-muted-foreground">{t('nativeQueue.settings')}</p>
    {!writable && <p>{t('nativeQueue.readOnly')}</p>}
    {queue.error && <p role="alert" className="text-destructive">{queue.error}</p>}
    {queue.data?.legacyDraft && <div className="mt-2 rounded border p-2">
      <p>{t('nativeQueue.legacy')}</p><p className="whitespace-pre-wrap">{queue.data.legacyDraft.content}</p>
      <Button size="sm" variant="outline" disabled={!writable} onClick={() => void queue.act(async () => { await readApiJson(await api.sessionQueue.importLegacy(sessionId)); })}>{t('nativeQueue.importLegacy')}</Button>
      <Button size="sm" variant="outline" onClick={() => void queue.act(() => onRestore(queue.data!.legacyDraft!))}>{t('historyOperation.restoreDraft')}</Button>
    </div>}
    {entries.map((entry, index) => <div key={entry.id} className="mt-2 rounded border p-2">
      {editing?.id === entry.id ? <textarea className="w-full rounded border bg-background p-2" value={editing.text} onChange={(event) => setEditing({ id: entry.id, text: event.target.value })} /> : <p className="whitespace-pre-wrap">{entry.input.content}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {editing?.id === entry.id ? <Button size="sm" disabled={!writable} onClick={() => void queue.act(async () => { await queue.change({ operationId: crypto.randomUUID(), kind: 'update', queuedInputId: entry.id, input: { ...entry.input, content: editing.text } }); setEditing(null); })}>{t('nativeQueue.save')}</Button> : <Button size="sm" variant="outline" disabled={!writable} onClick={() => setEditing({ id: entry.id, text: entry.input.content })}>{t('nativeQueue.edit')}</Button>}
        <Button size="sm" variant="outline" disabled={!writable} onClick={() => void queue.act(() => queue.change({ operationId: crypto.randomUUID(), kind: 'remove', queuedInputId: entry.id }))}>{t('nativeQueue.remove')}</Button>
        <Button size="sm" variant="outline" disabled={!writable || index === 0} onClick={() => void queue.act(async () => {
          const ids = entries.map((input) => input.id); [ids[index - 1], ids[index]] = [ids[index], ids[index - 1]];
          await queue.change({ operationId: crypto.randomUUID(), kind: 'reorder', queuedInputIds: ids });
        })}>{t('nativeQueue.moveUp')}</Button>
        <Button size="sm" variant="outline" onClick={() => void queue.act(() => onRestore(entry.input))}>{t('historyOperation.restoreDraft')}</Button>
        <Button size="sm" variant="outline" disabled={!writable || !canStart} onClick={() => void queue.act(async () => { await readApiJson(await api.sessionQueue.start(sessionId, crypto.randomUUID(), entry.id)); })}>{t('nativeQueue.start')}</Button>
      </div>
    </div>)}
    {pending.map((operation) => <div key={operation.operationId} className="mt-2">
      <p>{t(`nativeQueue.kind.${operation.kind}`)}: {t(`historyOperation.state.${operation.status}`)} {operation.error}</p>
      {operation.needsReconciliation && <p>{t('nativeQueue.receiptPending')}</p>}
      {(operation.needsReconciliation || ['unknown', 'submitting'].includes(operation.status)) && <Button size="sm" variant="outline" onClick={() => void queue.act(async () => { await readApiJson(await api.sessionQueue.reconcile(sessionId, operation.operationId)); })}>{t('historyOperation.reconcile')}</Button>}
      {operation.input && <Button size="sm" variant="outline" onClick={() => void queue.act(() => onRestore(operation.input!))}>{t('historyOperation.restoreDraft')}</Button>}
    </div>)}
    {queue.intent && <div className="mt-2"><p>{t('nativeQueue.pending')}</p>
      <Button size="sm" variant="outline" onClick={() => void queue.act(() => queue.change(queue.intent!))}>{t('nativeQueue.retry')}</Button>
      <Button size="sm" variant="outline" onClick={() => void queue.act(() => onRestore(queue.intent!.input))}>{t('historyOperation.restoreDraft')}</Button>
      <Button size="sm" variant="outline" onClick={() => void queue.act(async () => { if (await queue.cancelIntent()) { await onRestore(queue.intent!.input); queue.clearIntent(); } })}>{t('historyOperation.cancelUnsubmitted')}</Button>
    </div>}
  </section>;
}
