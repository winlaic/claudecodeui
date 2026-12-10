import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import { Button } from '@/shared/ui';
import { useSessionOperationReceipt } from '@/modules/chat/hooks/useSessionOperationReceipt';
import type { ServerEvent, SessionForkOperation } from '@/shared/types';

/** ChatInterface provides a persistent recovery entry when native creation succeeded or its response was lost. */
export function ForkOperationResult({ sessionId, subscribe }: { sessionId: string; subscribe: (listener: (event: ServerEvent) => void) => () => void }) {
  const { t } = useTranslation('chat');
  const { operation, error, busy, reconcile } = useSessionOperationReceipt<SessionForkOperation>(sessionId, 'fork_operation', subscribe, api.sessionForks.latest, api.sessionForks.reconcile);
  // Manual association is available only for a native fork the user has inspected after a lost response.
  const [nativeId, setNativeId] = useState('');
  // Retain this operation’s failure separately from its recorded result.
  const [associationError, setAssociationError] = useState<string | null>(null);
  // Track the in-flight request so duplicate actions can be disabled.
  const [associating, setAssociating] = useState(false);
  if (!operation || (operation.status === 'applied' && !operation.needsReconciliation)) return null;
  return <div role="status" className="mx-3 mb-2 rounded border p-3 text-sm">
    <p>{t('nativeCommands.fork')}: {t(`historyOperation.state.${operation.status}`)}</p>
    {(error || operation.error) && <p className="text-destructive">{error ?? operation.error}</p>}
    {operation.status === 'applied' && <Link to={`/session/${encodeURIComponent(operation.forkSessionId)}`}>{t('nativeCommands.openSession')}</Link>}
    {operation.status === 'unknown' && <form className="mt-2 space-y-2" onSubmit={(event) => {
      event.preventDefault(); setAssociating(true); setAssociationError(null);
      void api.sessionForks.associate(sessionId, operation.operationId, nativeId).then(readApiJson).then(() => reconcile())
        .catch((error) => setAssociationError(error instanceof Error ? error.message : String(error))).finally(() => setAssociating(false));
    }}><p>{t('nativeCommands.associateDescription')}</p><input aria-label={t('nativeCommands.nativeId')} value={nativeId} onChange={(event) => setNativeId(event.target.value)} className="rounded border bg-background p-2" /><Button type="submit" size="sm" disabled={associating || !nativeId.trim()}>{t('nativeCommands.associate')}</Button>{associationError && <p role="alert" className="text-destructive">{associationError}</p>}</form>}
    {(operation.status === 'unknown' || operation.status === 'submitting' || operation.needsReconciliation) && <Button size="sm" disabled={busy} variant="outline" onClick={() => void reconcile()}>{t('historyOperation.reconcile')}</Button>}
  </div>;
}
