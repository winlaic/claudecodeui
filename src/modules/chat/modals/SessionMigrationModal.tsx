import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import { Button, Dialog, DialogContent, DialogTitle } from '@/shared/ui';
import type { SessionMigrationReport } from '@/shared/types';

/** Native session tools require the official preview before the user confirms a legacy format migration. */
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
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}><DialogContent className="max-w-lg">
    <DialogTitle>{t('migration.title')}</DialogTitle><p>{t('migration.description')}</p>
    {preview ? <p>{t('migration.preview')}: {t(`migration.report.${preview.report.status}`)}</p> : !error && <p>{t('migration.scanning')}</p>}
    {preview?.report.message && <p>{preview.report.message}</p>}
    {preview?.report.status === 'skipped_busy' && <p>{t('migration.busy')}</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={onClose}>{t('historyOperation.cancel')}</Button><Button disabled={busy || preview?.report.status !== 'eligible'} onClick={() => void submit()}>{t('migration.confirm')}</Button></div>
  </DialogContent></Dialog>;
}
