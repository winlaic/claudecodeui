import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { browseFilesystemFolders } from '@/modules/project-creation-wizard/utils/workspaceApi';
import type { FolderSuggestion } from '@/shared/types';

/** FolderBrowserModal delegates directory requests and local filtering to this controller. */
export function useFolderBrowser(isOpen: boolean) {
  const { t } = useTranslation();
  // The successfully loaded directory is the base for navigation and folder creation.
  const [currentPath, setCurrentPath] = useState('~');
  // Keep the full directory listing so filtering does not make network requests.
  const [folders, setFolders] = useState<FolderSuggestion[]>([]);
  // Directory loading is distinct from the modal's optional create-folder request.
  const [loadingFolders, setLoadingFolders] = useState(false);
  // Search belongs to the current directory and clears when navigating to another one.
  const [filter, setFilter] = useState('');
  // Hidden directories can be included without reloading their parent.
  const [showHiddenFolders, setShowHiddenFolders] = useState(false);
  // Both navigation and folder-creation failures are displayed in the current browser.
  const [error, setError] = useState<string | null>(null);
  // A late request must not replace the directory selected by a newer navigation.
  const request = useRef(0);
  const loadFolders = useCallback(async (path: string) => {
    const id = ++request.current;
    setLoadingFolders(true);
    setFilter('');
    setError(null);
    try {
      const result = await browseFilesystemFolders(path);
      if (request.current !== id) return;
      setCurrentPath(result.path);
      setFolders(result.suggestions);
    } catch (loadError) {
      if (request.current === id) setError(loadError instanceof Error ? loadError.message : t('folderBrowser.loadFailed'));
    } finally {
      if (request.current === id) setLoadingFolders(false);
    }
  }, [t]);
  // Locale changes update future errors without reopening the user's chosen directory.
  const load = useRef(loadFolders);
  useEffect(() => { load.current = loadFolders; }, [loadFolders]);
  useEffect(() => {
    if (isOpen) void load.current('~');
    return () => { request.current++; };
  }, [isOpen]);
  const visibleFolders = useMemo(() => {
    const query = filter.trim().toLocaleLowerCase();
    return folders.filter(folder => (showHiddenFolders || !folder.name.startsWith('.'))
      && folder.name.toLocaleLowerCase().includes(query))
      .sort((first, second) => first.name.localeCompare(second.name, undefined, { sensitivity: 'base' }));
  }, [filter, folders, showHiddenFolders]);
  return { currentPath, visibleFolders, loadingFolders, filter, setFilter, showHiddenFolders, setShowHiddenFolders, error, setError, loadFolders };
}
