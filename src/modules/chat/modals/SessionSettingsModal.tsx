import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import { Button, Dialog, DialogContent, DialogTitle } from '@/shared/ui';
import type { NativePermissionProfile, ProviderModelOption, ProviderSessionSettings, SessionMetadataSnapshot } from '@/shared/types';

type Props = { sessionId: string; snapshot: SessionMetadataSnapshot; models: ProviderModelOption[]; onClose: () => void; onSaved: () => Promise<void> };

/** NativeSessionTools opens future-turn settings without changing a running turn's input. */
export function SessionSettingsModal({ sessionId, snapshot, models, onClose, onSaved }: Props) {
  const { t } = useTranslation('chat');
  // Only changed fields are sent; unknown fields never replace existing native values.
  const [changed, setChanged] = useState<ProviderSessionSettings>({});
  // Submission state prevents overlapping updates within this dialog.
  const [busy, setBusy] = useState(false);
  // Native validation failures keep the settings draft available for correction.
  const [error, setError] = useState<string | null>(null);
  // Available policies come from this project's native configuration and requirements, including custom profile IDs.
  const [profiles, setProfiles] = useState<NativePermissionProfile[]>([]);
  useEffect(() => {
    let stopped = false;
    void api.sessionMetadata.permissionProfiles(sessionId).then(readApiJson<{ data: NativePermissionProfile[] }>).then(({ data }) => { if (!stopped) setProfiles(data); })
      .catch((error) => { if (!stopped) setError(error instanceof Error ? error.message : String(error)); });
    return () => { stopped = true; };
  }, [sessionId]);
  const draft = { ...snapshot.native?.settings, ...changed };
  const set = (patch: ProviderSessionSettings) => setChanged((value) => ({ ...value, ...patch }));
  const effort = models.find((model) => model.value === draft.model)?.effort?.values ?? [];
  const save = async () => {
    setBusy(true); setError(null);
    try { await readApiJson(await api.sessionMetadata.updateSettings(sessionId, changed)); await onSaved(); onClose(); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  const selectClass = 'w-full rounded border bg-background px-2 py-1.5 text-sm';
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}><DialogContent className="max-w-md">
    <DialogTitle>{t('sessionTools.settings')}</DialogTitle>
    <p className="text-xs text-muted-foreground">{t('sessionTools.futureTurns')}</p>
    {!snapshot.native?.settingsKnown && <p className="text-xs text-muted-foreground">{t('sessionTools.settingsNotLoaded')}</p>}
    <label>{t('sessionTools.model')}<select className={selectClass} value={draft.model ?? ''} onChange={(event) => set({ model: event.target.value })}>
      <option value="" disabled>{t('sessionTools.keepNative')}</option>{models.map((model) => <option key={model.value} value={model.value}>{model.label}</option>)}
      {draft.model && !models.some((model) => model.value === draft.model) && <option value={draft.model}>{draft.model}</option>}
    </select></label>
    <label>{t('sessionTools.effort')}<select className={selectClass} value={draft.effort ?? ''} onChange={(event) => set({ effort: event.target.value || null })}>
      <option value="">{t('sessionTools.nativeDefault')}</option>{effort.map((entry) => <option key={entry.value} value={entry.value}>{entry.description ?? entry.value}</option>)}
      {draft.effort && !effort.some((entry) => entry.value === draft.effort) && <option value={draft.effort}>{draft.effort}</option>}
    </select></label>
    <label>{t('sessionTools.permissions')}<select className={selectClass} value={draft.permissions ?? ''} onChange={(event) => set({ permissions: event.target.value })}>
      <option value="" disabled>{t('sessionTools.keepNative')}</option>{profiles.map((profile) => <option key={profile.id} value={profile.id} disabled={!profile.allowed}>{profile.description ?? profile.id}</option>)}
      {draft.permissions && !profiles.some((profile) => profile.id === draft.permissions) && <option value={draft.permissions}>{draft.permissions}</option>}
    </select></label>
    <label>{t('sessionTools.tier')}<select className={selectClass} value={draft.serviceTier ?? ''} onChange={(event) => set({ serviceTier: event.target.value || null })}>
      <option value="">{t('sessionTools.nativeDefault')}</option><option value="flex">Flex</option><option value="priority">Priority</option>
    </select></label>
    <label>{t('sessionTools.approval')}<select className={selectClass} value={draft.approvalPolicy ?? ''} onChange={(event) => set({ approvalPolicy: event.target.value as ProviderSessionSettings['approvalPolicy'] })}>
      <option value="" disabled>{t('sessionTools.keepNative')}</option><option value="on-request">{t('sessionTools.onRequest')}</option><option value="untrusted">{t('sessionTools.untrusted')}</option><option value="never">{t('sessionTools.never')}</option>
    </select></label>
    <label>{t('sessionTools.mode')}<select className={selectClass} value={draft.mode ?? ''} onChange={(event) => set({ mode: event.target.value as ProviderSessionSettings['mode'] })}>
      <option value="" disabled>{t('sessionTools.keepNative')}</option><option value="default">Default</option><option value="plan">Plan</option>
    </select></label>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <Button disabled={busy || !Object.keys(changed).length} onClick={() => void save()}>{t('sessionTools.save')}</Button>
  </DialogContent></Dialog>;
}
