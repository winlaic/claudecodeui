import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GitFork, Loader2 } from 'lucide-react';

import { api, readApiJson } from '@/shared/api';
import { Button, Input } from '@/shared/ui';
import { ComposerErrorNotice } from '@/modules/chat/composer/ComposerErrorNotice';
import { SessionOperationDialog } from '@/modules/chat/modals/SessionOperationDialog';

/** ForkOperationError opens this native dialog only when a lost fork response needs explicit association. */
export function SessionForkAssociationModal({ sessionId, operationId, onClose, onAssociated }: {
  sessionId: string; operationId: string; onClose: () => void; onAssociated: () => Promise<void>;
}) {
  const { t } = useTranslation('chat');
  const formId = useId();
  const inputId = useId();
  // Only the user can identify an inspected native fork after a lost response.
  const [nativeId, setNativeId] = useState('');
  // Keep the association request single and retain its failure in this dialog.
  const [busy, setBusy] = useState(false);
  // A failed association leaves the entered ID available for correction.
  const [error, setError] = useState<string | null>(null);
  return <SessionOperationDialog title={t('nativeCommands.associate')} description={t('nativeCommands.associateDescription')} icon={GitFork} busy={busy} onClose={onClose}
    footer={<>
      <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t('historyOperation.cancel')}</Button>
      <Button type="submit" form={formId} disabled={busy || !nativeId.trim()}>{busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}{t('nativeCommands.associate')}</Button>
    </>}>
    <form id={formId} className="space-y-4" onSubmit={(event) => {
      event.preventDefault(); setBusy(true); setError(null);
      void api.sessionForks.associate(sessionId, operationId, nativeId).then(readApiJson).then(onAssociated).then(onClose)
        .catch((error) => setError(error instanceof Error ? error.message : String(error))).finally(() => setBusy(false));
    }}>
      <div className="space-y-2">
        <label htmlFor={inputId} className="text-xs font-medium text-muted-foreground">{t('nativeCommands.nativeId')}</label>
        <Input id={inputId} value={nativeId} onChange={(event) => setNativeId(event.target.value)} className="h-10 rounded-xl bg-background" />
      </div>
      {error && <ComposerErrorNotice title={t('operationError.fork')}><p className="mt-1 break-words">{error}</p></ComposerErrorNotice>}
    </form>
  </SessionOperationDialog>;
}
