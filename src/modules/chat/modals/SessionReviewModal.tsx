import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import { Button, Dialog, DialogContent, DialogTitle } from '@/shared/ui';
import type { SessionReviewTarget, SessionNativeRunOperation } from '@/shared/types';

/** Native session tools let the user choose repository review scope and whether its findings enter the current conversation. */
export function SessionReviewModal({ sessionId, historyVersion, onClose, onStarted }: { sessionId: string; historyVersion: number; onClose: () => void; onStarted: (operation: SessionNativeRunOperation) => void }) {
  const { t } = useTranslation('chat');
  // Review target and its argument are an unsent form draft.
  const [targetType, setTargetType] = useState<SessionReviewTarget['type']>('uncommittedChanges');
  // Retain this unsent form or view choice independently of conversation history.
  const [argument, setArgument] = useState('');
  // Independent review creates a separate conversation; inline review adds findings to this history.
  const [scope, setScope] = useState<'current' | 'separate'>('current');
  // Keep a stable identity throughout submission and recovery of this confirmed intent.
  const [operationId] = useState(() => crypto.randomUUID());
  // The form remains visible with its full draft if submission fails.
  const [error, setError] = useState<string | null>(null);
  // Track the in-flight request so duplicate actions can be disabled.
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const target: SessionReviewTarget = targetType === 'baseBranch' ? { type: targetType, branch: argument } : targetType === 'commit' ? { type: targetType, sha: argument, title: null } : targetType === 'custom' ? { type: targetType, instructions: argument } : { type: targetType };
    setBusy(true); setError(null);
    try { const { data } = await readApiJson<{ data: SessionNativeRunOperation }>(await api.sessionRuns.start(sessionId, { operationId, historyVersion, request: { kind: 'review', target }, scope })); onStarted(data); onClose(); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}><DialogContent className="max-w-lg">
    <DialogTitle>{t('nativeCommands.review')}</DialogTitle>
    <label>{t('nativeCommands.reviewTarget')}<select value={targetType} className="ml-2 rounded border bg-background p-2" onChange={(event) => { setTargetType(event.target.value as SessionReviewTarget['type']); setArgument(''); }}>
      {(['uncommittedChanges', 'baseBranch', 'commit', 'custom'] as const).map((type) => <option key={type} value={type}>{t(`nativeCommands.targets.${type}`)}</option>)}
    </select></label>
    {targetType !== 'uncommittedChanges' && <textarea aria-label={t('nativeCommands.reviewArgument')} value={argument} onChange={(event) => setArgument(event.target.value)} className="w-full rounded border bg-background p-2" />}
    <label>{t('nativeCommands.reviewScope')}<select value={scope} className="ml-2 rounded border bg-background p-2" onChange={(event) => setScope(event.target.value as 'current' | 'separate')}>
      <option value="current">{t('nativeCommands.currentSession')}</option><option value="separate">{t('nativeCommands.separateSession')}</option>
    </select></label>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={onClose}>{t('historyOperation.cancel')}</Button><Button disabled={busy || (targetType !== 'uncommittedChanges' && !argument.trim())} onClick={() => void submit()}>{t('nativeCommands.startReview')}</Button></div>
  </DialogContent></Dialog>;
}
