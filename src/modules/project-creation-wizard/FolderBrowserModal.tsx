import { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ArrowUp, Eye, EyeOff, FolderOpen, FolderPlus, Loader2, Plus, Search, X } from 'lucide-react';

import { Button, Input } from '@/shared/ui';
import { useFolderBrowser } from '@/modules/project-creation-wizard/hooks/useFolderBrowser';
import { createFolderInFilesystem } from '@/modules/project-creation-wizard/utils/workspaceApi';
import { getParentPath, joinFolderPath } from '@/modules/project-creation-wizard/utils/pathUtils';
import '@/modules/project-creation-wizard/projectCreation.css';

type FolderBrowserModalProps = {
  isOpen: boolean;
  onClose: () => void;
  onFolderSelected: (folderPath: string) => void;
};

/** WorkspacePathField opens this independent portal to browse, filter or create workspace folders. */
export default function FolderBrowserModal({ isOpen, onClose, onFolderSelected }: FolderBrowserModalProps) {
  const { t } = useTranslation();
  const { currentPath, visibleFolders, loadingFolders, filter, setFilter, showHiddenFolders, setShowHiddenFolders, error, setError, loadFolders } = useFolderBrowser(isOpen);
  // New-folder controls are optional and do not replace the directory list or its search field.
  const [showNewFolderInput, setShowNewFolderInput] = useState(false);
  // Retain the proposed folder name while creation is pending or fails.
  const [newFolderName, setNewFolderName] = useState('');
  // Prevent multiple folder-creation requests and closing the browser during that operation.
  const [creatingFolder, setCreatingFolder] = useState(false);
  const resetNewFolderState = () => { setShowNewFolderInput(false); setNewFolderName(''); };
  const handleClose = () => { setError(null); setFilter(''); resetNewFolderState(); onClose(); };
  const handleCreateFolder = useCallback(async () => {
    if (!newFolderName.trim() || creatingFolder) return;
    setCreatingFolder(true);
    setError(null);
    try {
      const createdPath = await createFolderInFilesystem(joinFolderPath(currentPath, newFolderName));
      resetNewFolderState();
      await loadFolders(createdPath);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : t('folderBrowser.createFailed'));
    } finally { setCreatingFolder(false); }
  }, [creatingFolder, currentPath, loadFolders, newFolderName, setError, t]);
  const parentPath = getParentPath(currentPath);
  if (!isOpen) return null;

  // Glass creates a containing block; a body portal keeps this secondary panel sized to the viewport.
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/25 p-3 backdrop-blur-sm sm:p-5">
      <div role="dialog" aria-modal="true" aria-labelledby="folder-browser-title"
        className="project-creation-dialog liquid-dialog flex max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border text-foreground">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border/40 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary"><FolderOpen className="h-5 w-5" /></div>
            <h3 id="folder-browser-title" className="text-lg font-semibold">{t('folderBrowser.title')}</h3>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button type="button" onClick={() => setShowHiddenFolders(previous => !previous)} aria-pressed={showHiddenFolders}
              aria-label={showHiddenFolders ? t('folderBrowser.hideHidden') : t('folderBrowser.showHidden')}
              className={`rounded-xl p-2 transition-colors hover:bg-muted/40 ${showHiddenFolders ? 'bg-primary/10 text-primary' : 'text-muted-foreground'}`}>
              {showHiddenFolders ? <Eye className="h-5 w-5" /> : <EyeOff className="h-5 w-5" />}
            </button>
            <button type="button" onClick={() => setShowNewFolderInput(previous => !previous)} aria-pressed={showNewFolderInput}
              aria-label={t('folderBrowser.createNew')} className="rounded-xl p-2 text-muted-foreground transition-colors hover:bg-muted/40 hover:text-primary"><Plus className="h-5 w-5" /></button>
            <button type="button" onClick={handleClose} disabled={creatingFolder} aria-label={t('common:misc.close')}
              className="rounded-xl p-2 text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"><X className="h-5 w-5" /></button>
          </div>
        </div>
        <div className="shrink-0 space-y-3 px-5 py-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" value={filter} onChange={event => setFilter(event.target.value)}
              aria-label={t('folderBrowser.filterFolders')} placeholder={t('folderBrowser.filterFolders')} className="pl-9" />
          </div>
          <div className="flex min-w-0 items-center gap-2 text-muted-foreground">
            {parentPath && <button type="button" onClick={() => void loadFolders(parentPath)} aria-label={t('folderBrowser.parentFolder')}
              className="shrink-0 rounded-lg p-1.5 transition-colors hover:bg-muted/40 hover:text-foreground"><ArrowUp className="h-4 w-4" /></button>}
            <code className="truncate text-xs" title={currentPath}>{currentPath}</code>
          </div>
          {showNewFolderInput && <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border/40 bg-muted/20 p-3">
            <Input value={newFolderName} onChange={event => setNewFolderName(event.target.value)} aria-label={t('folderBrowser.newFolderPlaceholder')}
              placeholder={t('folderBrowser.newFolderPlaceholder')} className="min-w-0 flex-1" disabled={creatingFolder} autoFocus
              onKeyDown={event => {
                if (event.key === 'Enter') { event.preventDefault(); void handleCreateFolder(); }
                if (event.key === 'Escape') resetNewFolderState();
              }} />
            <Button type="button" size="sm" onClick={() => void handleCreateFolder()} disabled={!newFolderName.trim() || creatingFolder}>
              {creatingFolder ? <Loader2 className="h-4 w-4 animate-spin" /> : t('folderBrowser.create')}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={resetNewFolderState} disabled={creatingFolder}>{t('common:cancel')}</Button>
          </div>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 sm:px-5">
          {loadingFolders ? <div role="status" className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
            : visibleFolders.length === 0 ? <p className="py-10 text-center text-sm text-muted-foreground">
              {t(filter.trim() ? 'folderBrowser.noMatches' : 'folderBrowser.noSubfolders')}
            </p> : <div className="space-y-1">
              {visibleFolders.map(folder => <div key={folder.path} className="flex items-center gap-2 rounded-xl transition-colors hover:bg-muted/30">
                <button type="button" onClick={() => void loadFolders(folder.path)} className="flex min-w-0 flex-1 items-center gap-3 px-3 py-3 text-left">
                  <FolderPlus className="h-5 w-5 shrink-0 text-primary" /><span className="truncate text-sm font-medium">{folder.name}</span>
                </button>
                <Button type="button" variant="ghost" size="sm" onClick={() => onFolderSelected(folder.path)} disabled={creatingFolder}
                  aria-label={t('folderBrowser.selectFolder', { name: folder.name })} className="mr-1 text-xs">{t('folderBrowser.select')}</Button>
              </div>)}
            </div>}
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border/40 px-5 py-4">
          <Button type="button" variant="outline" onClick={handleClose} disabled={creatingFolder}>{t('common:cancel')}</Button>
          <Button type="button" onClick={() => onFolderSelected(currentPath)} disabled={loadingFolders || creatingFolder}>{t('folderBrowser.useThisFolder')}</Button>
        </div>
      </div>
    </div>, document.body,
  );
}
