import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Database, Loader2 } from 'lucide-react';

import { api, readApiJson } from '@/shared/api';
import { Button } from '@/shared/ui';
import type { SessionMigrationReport } from '@/shared/types';
import { SessionOperationDialog } from '@/modules/chat/modals/SessionOperationDialog';
import { ComposerErrorNotice } from '@/modules/chat/composer/ComposerErrorNotice';

/** SessionHistoryPreviewModal offers the official preview before confirming a legacy history migration. */
export function SessionMigrationModal({ sessionId, onClose, onStarted }: { sessionId: string; onClose: () => void; onStarted: () => void }) {
  const { t } = useTranslation('chat');
  // The preview binds the confirmation to its history revision and official eligibility report.
  const [preview, setPreview] = useState<{ report: SessionMigrationReport; historyVersion: number } | null>(null);
  // Stable submission identity allows a lost HTTP response to be queried without another apply.
  const [operationId] = useState(() => crypto.randomUUID());
  // Track the in-flight request so duplicate actions can be disabled.
  const [busy, setBusy] = useState(false);
  // Retain this operation’s failure separately from its recorded result.
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stopped = false;
    void api.sessionMigration.preview(sessionId).then(readApiJson<{ data: { report: SessionMigrationReport; historyVersion: number } }>).then(({ data }) => { if (!stopped) setPreview(data); })
      .catch((error) => { if (!stopped) setError(error instanceof Error ? error.message : String(error)); });
    return () => { stopped = true; };
  }, [sessionId]);
  const submit = async () => {
    if (!preview) return;
    setBusy(true); setError(null);
    try { await readApiJson(await api.sessionMigration.start(sessionId, { operationId, historyVersion: preview.historyVersion, confirmed: true })); onStarted(); onClose(); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  return <SessionOperationDialog title={t('migration.title')} description={t('migration.description')} icon={Database} busy={busy} onClose={onClose}
    footer={<>
      <Button variant="outline" disabled={busy} onClick={onClose}>{t('historyOperation.cancel')}</Button>
      <Button disabled={busy || preview?.report.status !== 'eligible'} onClick={() => void submit()}>{busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}{t('migration.confirm')}</Button>
    </>}>
    {preview ? <div className="space-y-2 rounded-xl border border-border/70 bg-muted/30 p-4">
      <p className="text-xs font-medium text-muted-foreground">{t('migration.preview')}</p>
      <p className="font-medium text-foreground">{t(`migration.report.${preview.report.status}`)}</p>
      {preview.report.message && <p className="break-words text-muted-foreground">{preview.report.message}</p>}
      {preview.report.status === 'skipped_busy' && <p className="text-muted-foreground">{t('migration.busy')}</p>}
    </div> : !error && <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />{t('migration.scanning')}</p>}
    {error && <ComposerErrorNotice title={t('operationError.migration')}><p className="mt-1 break-words">{error}</p></ComposerErrorNotice>}
  </SessionOperationDialog>;
}
