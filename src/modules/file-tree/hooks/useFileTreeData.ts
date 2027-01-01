import { useCallback, useEffect, useMemo, useState } from 'react';

import { api, readApiJson } from '@/shared/api';
import type { FileTreeNode, Project } from '@/shared/types';

type FileTreeSnapshot = {
  request: { projectId: string };
  files: FileTreeNode[];
  error: Error | null;
};

const EMPTY_TREE: FileTreeNode[] = [];

/** FileTree keeps a known-good list visible through refreshes of that project only. */
export function useFileTreeData(selectedProject: Project | null) {
  // Keep the last completed request with its result so switching projects cannot leak rows.
  const [snapshot, setSnapshot] = useState<FileTreeSnapshot | null>(null);
  // Refresh requests also cover explicit retries and post-mutation reloads.
  const [revision, setRevision] = useState(0);
  const refreshFiles = useCallback(() => setRevision(value => value + 1), []);
  const projectId = selectedProject?.projectId;
  const request = useMemo(() => projectId ? { projectId, revision } : null, [projectId, revision]);

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const { signal } = controller;
    const fetchFiles = async () => {
      try {
        const response = await api.getFiles(request.projectId, { signal });
        const files = await readApiJson<FileTreeNode[]>(response);
        if (!Array.isArray(files)) throw new Error('Invalid file list response');
        if (!signal.aborted) setSnapshot({ request, files, error: null });
      } catch (error) {
        if (signal.aborted) return;
        setSnapshot(previous => ({
          request,
          files: previous?.request.projectId === request.projectId ? previous.files : EMPTY_TREE,
          error: error instanceof Error ? error : new Error(String(error)),
        }));
      }
    };
    void fetchFiles();
    return () => controller.abort();
  }, [request]);

  return {
    files: snapshot && snapshot.request.projectId === projectId ? snapshot.files : EMPTY_TREE,
    loading: Boolean(request && request !== snapshot?.request),
    error: snapshot && snapshot.request === request ? snapshot.error : null,
    refreshFiles,
  };
}
