import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

import { api } from '@/shared/api';
import { Button } from '@/shared/ui';
import { useSessionOperationReceipt } from '@/modules/chat/hooks/useSessionOperationReceipt';
import type { ServerEvent, SessionNativeRunOperation } from '@/shared/types';

/** ChatInterface shows durable native model commands independently of whether the requesting HTTP call succeeded. */
export function NativeRunResult({ sessionId, subscribe }: { sessionId: string; subscribe: (listener: (event: ServerEvent) => void) => () => void }) {
  const { t } = useTranslation('chat');
  const { operation, error, busy, reconcile } = useSessionOperationReceipt<SessionNativeRunOperation>(sessionId, 'native_run_operation', subscribe, api.sessionRuns.latest, api.sessionRuns.reconcile);
  if (!operation) return null;
  return <div role="status" className="mx-3 mb-2 rounded border p-3 text-sm">
    <p>{t(`nativeCommands.${operation.request.kind}`)}: {t(`nativeCommands.state.${operation.status}`)}</p>
    {(error || operation.error) && <p className="text-destructive">{error ?? operation.error}</p>}
    {operation.sessionId !== sessionId && <Link to={`/session/${encodeURIComponent(operation.sessionId)}`}>{t('nativeCommands.openSession')}</Link>}
    {(['submitting', 'running', 'unknown'].includes(operation.status) || operation.needsReconciliation) && <Button size="sm" disabled={busy} variant="outline" onClick={() => void reconcile()}>{t('historyOperation.reconcile')}</Button>}
  </div>;
}
