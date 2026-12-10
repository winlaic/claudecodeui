import { useState } from 'react';
import { useHref } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import { Button } from '@/shared/ui';
import { CodexAutomaticTitlesSetting } from '@/modules/settings';
import { SessionMigrationModal } from '@/modules/chat/modals/SessionMigrationModal';
import { SessionReviewModal } from '@/modules/chat/modals/SessionReviewModal';
import { SessionSettingsModal } from '@/modules/chat/modals/SessionSettingsModal';
import { NativeSessionSearch } from '@/modules/chat/composer/NativeSessionSearch';
import { NativeActivityPanel } from '@/modules/chat/composer/NativeActivityPanel';
import type { ProviderModelOption, SessionMetadataSnapshot } from '@/shared/types';

/** ChatInterface exposes native metadata actions and opens the dedicated future-turn settings dialog. */
export function NativeSessionTools({ sessionId, snapshot, models, onRefresh }: { sessionId: string; snapshot: SessionMetadataSnapshot; models: ProviderModelOption[]; onRefresh: () => Promise<void> }) {
  const { t } = useTranslation('chat');
  const sessionHref = useHref(`/session/${encodeURIComponent(sessionId)}`);
  // Opening the dialog is a UI choice; its form owns the actual unsaved settings draft.
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Migration requires a separate official preview and user confirmation.
  const [migrationOpen, setMigrationOpen] = useState(false);
  // Review target selection is isolated from the composer draft.
  const [reviewOpen, setReviewOpen] = useState(false);
  // Background polling runs only while the user has expanded the native tools panel.
  const [expanded, setExpanded] = useState(false);
  // Metadata operations can fail independently of chat execution and preserve their retry context.
  const [error, setError] = useState<string | null>(null);
  const perform = async (action: () => Promise<void>) => {
    setError(null);
    try { await action(); await onRefresh(); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
  };
  if (!snapshot.capabilities.metadata.supported) return null;
  return <details className="mx-3 mb-2 rounded border p-2 text-sm" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary className="cursor-pointer">{t('sessionTools.title')}</summary>
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {snapshot.capabilities.migration?.available && <Button size="sm" variant="outline" onClick={() => setMigrationOpen(true)}>{t('migration.title')}</Button>}
      {snapshot.capabilities.nativeRuns?.supported && <>
        <Button size="sm" variant="outline" disabled={!snapshot.capabilities.nativeRuns.available} onClick={() => setReviewOpen(true)}>{t('nativeCommands.review')}</Button>
        <Button size="sm" variant="outline" disabled={!snapshot.capabilities.nativeRuns.available} onClick={() => void perform(async () => {
          await readApiJson(await api.sessionRuns.start(sessionId, { operationId: crypto.randomUUID(), historyVersion: snapshot.historyVersion ?? 0, request: { kind: 'compact' } }));
        })}>{t('nativeCommands.compact')}</Button>
      </>}
      <Button size="sm" variant="outline" disabled={!snapshot.capabilities.metadata.available} onClick={() => setSettingsOpen(true)}>{t('sessionTools.settings')}</Button>
      {snapshot.native?.title && snapshot.titleSource === 'legacy' && <Button size="sm" variant="outline" onClick={() => void perform(async () => { await readApiJson(await api.sessionMetadata.adoptTitle(sessionId)); })}>{t('sessionTools.adoptTitle')}</Button>}
      {!snapshot.nativeArchiveSynced && <Button size="sm" variant="outline" onClick={() => void perform(async () => { await readApiJson(await api.sessionMetadata.syncArchive(sessionId)); })}>{t('sessionTools.syncArchive')}</Button>}
      <Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(new URL(sessionHref, window.location.origin).href)}>{t('sessionTools.copyLink')}</Button>
      <Button size="sm" variant="outline" onClick={() => void perform(async () => {
        const response = await api.providerSessionId(sessionId);
        const body = await readApiJson<{ data: { providerSessionId: string } }>(response);
        await navigator.clipboard.writeText(body.data.providerSessionId);
      })}>{t('sessionTools.copyNativeId')}</Button>
    </div>
    {snapshot.capabilities.titles.supported && <div className="mt-3"><CodexAutomaticTitlesSetting /></div>}
    {error && <p role="alert" className="mt-2 text-destructive">{error}</p>}
    {expanded && snapshot.capabilities.search?.available && <NativeSessionSearch key={`search-${sessionId}`} sessionId={sessionId} />}
    {snapshot.capabilities.activities.available && <NativeActivityPanel key={sessionId} sessionId={sessionId} visible={expanded} onActivityChanged={onRefresh} />}
    {migrationOpen && <SessionMigrationModal sessionId={sessionId} onClose={() => setMigrationOpen(false)} onStarted={() => { void onRefresh(); }} />}
    {reviewOpen && <SessionReviewModal sessionId={sessionId} historyVersion={snapshot.historyVersion ?? 0} onClose={() => setReviewOpen(false)} onStarted={() => { void onRefresh(); }} />}
    {settingsOpen && <SessionSettingsModal sessionId={sessionId} snapshot={snapshot} models={models} onClose={() => setSettingsOpen(false)} onSaved={onRefresh} />}
  </details>;
}
