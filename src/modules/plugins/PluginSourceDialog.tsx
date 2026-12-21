import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GitBranch, Loader2 } from 'lucide-react';

import { Button, Dialog, DialogContent, DialogTitle, Input } from '@/shared/ui';
import type { PluginSource } from '@/shared/types';

/** PluginSettingsTab edits a saved install source without changing an already-running plugin. */
export function PluginSourceDialog({ name, source, onSave, onClose }: {
  name: string;
  source: PluginSource;
  onSave: (source: PluginSource) => Promise<{ success: boolean; error?: string }>;
  onClose: () => void;
}) {
  const { t } = useTranslation('settings');
  const id = useId();
  // Keep edits local until the server acknowledges Save; cancelling never changes the source.
  const [draft, setDraft] = useState(source);
  // Prevent concurrent saves and leave rejected edits available for correction.
  const [saving, setSaving] = useState(false);
  // A rejected source remains editable, with its server validation error shown inline.
  const [error, setError] = useState('');
  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}>
    <DialogContent wrapperClassName="z-[10050]" data-escape-layer
      className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto p-5 backdrop-blur-xl sm:p-6"
      style={{ background: 'rgb(var(--glass-surface-strong))' }} aria-labelledby={`${id}-title`}>
      <div className="mb-5 flex items-center gap-3"><GitBranch className="h-5 w-5 text-muted-foreground" />
        <div className="min-w-0"><DialogTitle id={`${id}-title`} className="not-sr-only text-base font-semibold">{t('pluginSettings.repository.title')}</DialogTitle>
          <p className="truncate text-xs text-muted-foreground">{name}</p></div></div>
      <form onSubmit={async event => {
        event.preventDefault();
        if (saving) return;
        setSaving(true); setError('');
        try {
          const result = await onSave({ url: draft.url.trim(), branch: draft.branch.trim() });
          if (result.success) onClose();
          else setError(result.error ?? t('pluginSettings.repository.saveFailed'));
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : t('pluginSettings.repository.saveFailed'));
        } finally { setSaving(false); }
      }} className="space-y-4">
        <div className="space-y-1.5"><label htmlFor={`${id}-url`} className="text-sm font-medium">{t('pluginSettings.repository.url')}</label>
          <Input id={`${id}-url`} value={draft.url} onChange={event => setDraft({ ...draft, url: event.target.value })}
            required maxLength={2048} autoCapitalize="none" autoCorrect="off" spellCheck={false} disabled={saving} /></div>
        <div className="space-y-1.5"><label htmlFor={`${id}-branch`} className="text-sm font-medium">{t('pluginSettings.repository.branch')}</label>
          <Input id={`${id}-branch`} value={draft.branch} onChange={event => setDraft({ ...draft, branch: event.target.value })}
            placeholder={t('pluginSettings.repository.defaultBranch')} maxLength={255} autoCapitalize="none" autoCorrect="off" spellCheck={false} disabled={saving} /></div>
        <p className="text-xs leading-relaxed text-muted-foreground">{t('pluginSettings.repository.description')}</p>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>{t('pluginSettings.cancel')}</Button>
          <Button type="submit" disabled={saving || !draft.url.trim()}>{saving && <Loader2 className="h-4 w-4 animate-spin" />}{t('pluginSettings.repository.save')}</Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}
