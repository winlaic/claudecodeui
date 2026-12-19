import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, LockKeyhole } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { SessionOperationDialog } from '@/modules/chat/modals/SessionOperationDialog';
import { api, readApiJson } from '@/shared/api';
import type { PendingChatInput, WriterRecoveryPreview } from '@/shared/types';
import { Button } from '@/shared/ui';

/** PendingInputCard asks for a second confirmation using actual OS writer identity before terminating and retrying. */
export function WriterConflictDialog({ input, onRetry, onClose }: {
  input: PendingChatInput;
  onRetry: (input: PendingChatInput, token: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation('chat');
  // The short-lived server token binds the confirmation to the process displayed here.
  const [preview, setPreview] = useState<WriterRecoveryPreview | null>(null);
  // Loading and stopping disable repeat actions while preserving a readable confirmation.
  const [busy, setBusy] = useState<'loading' | 'stopping' | null>('loading');
  // Inspection and termination errors stay inside the dialog, with the original input retained in its card.
  const [error, setError] = useState<string | null>(null);
  const confirming = useRef(false);
  const inspect = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await readApiJson<{ data: WriterRecoveryPreview }>(await api.sessionWriterRecovery.preview(input.sessionKey, { signal }));
      if (signal?.aborted) return;
      if (result.data.threadId !== input.writerThreadId) throw new Error(t('writerRecovery.threadChanged'));
      setPreview(result.data);
    } catch (failure) {
      if (!signal?.aborted) setError(failure instanceof Error ? failure.message : String(failure));
    } finally { if (!signal?.aborted) setBusy(null); }
  }, [input.sessionKey, input.writerThreadId, t]);
  useEffect(() => {
    const controller = new AbortController();
    void inspect(controller.signal);
    return () => controller.abort();
  }, [inspect]);
  const confirm = async () => {
    if (!preview || confirming.current) return;
    confirming.current = true;
    setBusy('stopping'); setError(null);
    try { await onRetry(input, preview.token); onClose(); }
    catch (failure) {
      setPreview(null);
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally { confirming.current = false; setBusy(null); }
  };
  const writer = preview?.writer;
  return <SessionOperationDialog title={t('writerRecovery.title')} description={t('writerRecovery.description')}
    icon={LockKeyhole} busy={busy === 'stopping'} onClose={onClose} footer={<>
      <Button type="button" variant="ghost" className="rounded-xl" disabled={busy === 'stopping'} onClick={onClose}>{t('writerRecovery.cancel')}</Button>
      {!preview && <Button type="button" variant="secondary" className="rounded-xl" disabled={Boolean(busy)} onClick={() => { setBusy('loading'); setError(null); void inspect(); }}>
        {busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}{t('writerRecovery.refresh')}
      </Button>}
      {preview && <Button type="button" variant="secondary" className="rounded-xl" disabled={Boolean(busy)} onClick={() => void confirm()}>
        {busy === 'stopping' && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
        {t(busy === 'stopping' ? 'writerRecovery.stopping' : writer ? 'writerRecovery.confirm' : 'writerRecovery.retry')}
      </Button>}
    </>}>
    {busy === 'loading' && <p role="status" className="flex items-center gap-2 py-3 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />{t('writerRecovery.loading')}</p>}
    {preview && <>
      {writer ? <>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-xl bg-muted/40 px-4 py-3 text-xs [&_dd]:min-w-0 [&_dd]:break-words [&_dt]:text-muted-foreground">
          <dt>{t('writerRecovery.program')}</dt><dd>{writer.executable}</dd>
          <dt>PID</dt><dd className="tabular-nums">{writer.pid}</dd>
          <dt>{t('writerRecovery.started')}</dt><dd>{writer.startedAt}</dd>
          {writer.cwd && <><dt>{t('writerRecovery.directory')}</dt><dd>{writer.cwd}</dd></>}
          <dt>{t('writerRecovery.thread')}</dt><dd className="font-mono text-[11px]">{preview.threadId}</dd>
        </dl>
        <div className="space-y-2 rounded-xl bg-amber-500/[0.07] px-4 py-3 text-xs leading-5 text-foreground/80">
          <p>{t('writerRecovery.impact', { count: writer.threadIds.length })}</p>
          <p>{t('writerRecovery.unsaved')}</p>
          {writer.threadIds.length > 1 && <details><summary className="cursor-pointer text-muted-foreground">{t('writerRecovery.otherThreads')}</summary>
            <ul className="mt-2 space-y-1 break-all font-mono text-[11px]">{writer.threadIds.map(id => <li key={id}>{id}</li>)}</ul>
          </details>}
        </div>
      </> : <p className="text-muted-foreground">{t('writerRecovery.released')}</p>}
      <p className="text-xs leading-5 text-muted-foreground">{t('writerRecovery.preserved')}</p>
    </>}
    {error && <p role="alert" className="rounded-xl bg-destructive/5 px-3 py-2 text-xs leading-5 text-destructive">{error}</p>}
  </SessionOperationDialog>;
}
