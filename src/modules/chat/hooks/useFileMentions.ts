import Fuse from 'fuse.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';

import { api } from '@/shared/api';
import type { ComposerEditorHandle, ComposerEditorKeyEvent, Project } from '@/shared/types';

export type MentionableFile = {
  name: string;
  path: string;
  type: 'file' | 'directory';
};

type UseFileMentionsOptions = {
  selectedProject: Project | null;
  input: string;
  setInput: Dispatch<SetStateAction<string>>;
  editorRef: RefObject<ComposerEditorHandle | null>;
};

type MentionLocation = {
  browsePath: string;
  directoryInput: string;
  query: string;
};

function joinMentionPath(directory: string, name: string) {
  return directory ? `${directory.replace(/\/$/, '')}/${name}` : name;
}

function readMentionLocation(rawQuery: string, projectRoot: string): MentionLocation {
  if (rawQuery === '~' || rawQuery.startsWith('~/')) {
    if (rawQuery === '~' || rawQuery === '~/') {
      return { browsePath: '~', directoryInput: rawQuery, query: '' };
    }
    const trailingSlash = rawQuery.endsWith('/');
    const parts = rawQuery.slice(2).split('/');
    if (trailingSlash) parts.pop();
    const query = trailingSlash ? '' : parts.pop() ?? '';
    const directory = parts.join('/');
    const directoryInput = directory ? `~/${directory}${trailingSlash ? '/' : ''}` : '~';
    return { browsePath: directory ? `~/${directory}` : '~', directoryInput, query };
  }

  if (rawQuery.startsWith('/')) {
    if (rawQuery === '/') return { browsePath: '/', directoryInput: '/', query: '' };
    const trailingSlash = rawQuery.endsWith('/');
    const parts = rawQuery.slice(1).split('/');
    if (trailingSlash) parts.pop();
    const query = trailingSlash ? '' : parts.pop() ?? '';
    const directory = parts.join('/');
    const directoryInput = directory ? `/${directory}${trailingSlash ? '/' : ''}` : '/';
    return { browsePath: directory ? `/${directory}` : '/', directoryInput, query };
  }

  if (!rawQuery) return { browsePath: projectRoot, directoryInput: '', query: '' };
  const parts = rawQuery.split('/');
  const trailingSlash = rawQuery.endsWith('/');
  if (trailingSlash) parts.pop();
  const query = trailingSlash ? '' : parts.pop() ?? '';
  const directoryInput = parts.join('/') + (trailingSlash && parts.length ? '/' : '');
  return {
    browsePath: directoryInput ? `${projectRoot.replace(/\/$/, '')}/${directoryInput.replace(/\/$/, '')}` : projectRoot,
    directoryInput,
    query,
  };
}

/** ChatComposer uses a shallow directory picker so `@` never scans nested project files. */
export function useFileMentions({ selectedProject, input, setInput, editorRef }: UseFileMentionsOptions) {
  const projectRoot = selectedProject?.fullPath ?? '';
  const [fileList, setFileList] = useState<MentionableFile[]>([]);
  const [fileMentions, setFileMentions] = useState<string[]>([]);
  const [showFileDropdown, setShowFileDropdown] = useState(false);
  // While a new folder listing is in flight, Enter must not fall through and send the draft.
  const [isFileDropdownLoading, setIsFileDropdownLoading] = useState(false);
  const [selectedFileIndex, setSelectedFileIndex] = useState(-1);
  const [cursorPosition, setCursorPosition] = useState(0);
  const [atSymbolPosition, setAtSymbolPosition] = useState(-1);
  const fileListRequestRef = useRef<AbortController | null>(null);

  const textBeforeCursor = input.slice(0, cursorPosition);
  const boundary = editorRef.current?.getCompletionBoundary(cursorPosition) ?? 0;
  const completionText = textBeforeCursor.slice(boundary);
  const relativeAt = completionText.lastIndexOf('@');
  const activeAtPosition = relativeAt < 0 ? -1 : boundary + relativeAt;
  const rawQuery = activeAtPosition < 0 ? '' : textBeforeCursor.slice(activeAtPosition + 1);
  const location = useMemo(() => readMentionLocation(rawQuery, projectRoot), [projectRoot, rawQuery]);

  useEffect(() => {
    if (activeAtPosition < 0 || rawQuery.includes(' ') || !projectRoot) {
      setShowFileDropdown(false);
      setAtSymbolPosition(-1);
      return;
    }

    setAtSymbolPosition(activeAtPosition);
    setShowFileDropdown(true);
    setSelectedFileIndex(-1);
  }, [activeAtPosition, projectRoot, rawQuery]);

  useEffect(() => {
    if (!showFileDropdown || !projectRoot) return;
    fileListRequestRef.current?.abort();
    const controller = new AbortController();
    fileListRequestRef.current = controller;
    setFileList([]);
    setIsFileDropdownLoading(true);

    void api.browseFilesystem(location.browsePath, { includeFiles: true, signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Could not browse this folder');
        const payload = await response.json() as { suggestions?: Array<{ name: string; path: string; type: string }> };
        if (controller.signal.aborted) return;
        setFileList((payload.suggestions ?? []).filter((entry): entry is MentionableFile =>
          (entry.type === 'file' || entry.type === 'directory') && typeof entry.name === 'string' && typeof entry.path === 'string'));
      })
      .catch(error => {
        if ((error as { name?: string })?.name !== 'AbortError' && !controller.signal.aborted) {
          setFileList([]);
          console.error('Error browsing files for a mention:', error);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsFileDropdownLoading(false);
      });

    return () => controller.abort();
  }, [location.browsePath, projectRoot, showFileDropdown]);

  const fileSearch = useMemo(() => new Fuse(fileList, { keys: ['name'], threshold: 0.38, ignoreLocation: true }), [fileList]);
  const filteredFiles = useMemo(() => {
    if (!location.query) return fileList.slice(0, 10);
    return fileSearch.search(location.query)
      .slice(0, 10)
      .map(result => result.item);
  }, [fileList, fileSearch, location.query]);

  const selectFile = useCallback((entry: MentionableFile) => {
    if (atSymbolPosition < 0) return;
    const suffixIndex = input.slice(atSymbolPosition + 1).search(/\s/);
    const tokenEnd = suffixIndex < 0 ? input.length : atSymbolPosition + 1 + suffixIndex;
    const beforeAt = input.slice(0, atSymbolPosition);
    const suffix = input.slice(tokenEnd);
    const selectedPath = joinMentionPath(location.directoryInput, entry.name);
    const nextText = entry.type === 'directory' ? `@${selectedPath}/` : selectedPath;
    const nextInput = `${beforeAt}${nextText}${entry.type === 'file' && !suffix.startsWith(' ') ? ' ' : ''}${suffix}`;
    const nextCursor = beforeAt.length + nextText.length + (entry.type === 'file' && !suffix.startsWith(' ') ? 1 : 0);

    setInput(nextInput);
    setCursorPosition(nextCursor);
    if (entry.type === 'file') {
      setFileMentions(previous => previous.includes(selectedPath) ? previous : [...previous, selectedPath]);
      setShowFileDropdown(false);
      setAtSymbolPosition(-1);
    }

    requestAnimationFrame(() => {
      editorRef.current?.setSelection(nextCursor, nextCursor);
      if (editorRef.current && !editorRef.current.isFocused()) editorRef.current.focus();
    });
  }, [atSymbolPosition, editorRef, input, location.directoryInput, setInput]);

  const handleFileMentionsKeyDown = useCallback((event: ComposerEditorKeyEvent): boolean => {
    if (!showFileDropdown) return false;
    if (event.key === 'Escape') {
      event.preventDefault();
      fileListRequestRef.current?.abort();
      setShowFileDropdown(false);
      return true;
    }
    if (isFileDropdownLoading && ['ArrowDown', 'ArrowUp', 'Tab', 'Enter'].includes(event.key)) {
      event.preventDefault();
      return true;
    }
    if (!filteredFiles.length) return false;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelectedFileIndex(index => index < filteredFiles.length - 1 ? index + 1 : 0);
      return true;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelectedFileIndex(index => index > 0 ? index - 1 : filteredFiles.length - 1);
      return true;
    }
    if (event.key === 'Tab' || event.key === 'Enter') {
      event.preventDefault();
      selectFile(filteredFiles[selectedFileIndex >= 0 ? selectedFileIndex : 0]);
      return true;
    }
    return false;
  }, [filteredFiles, isFileDropdownLoading, selectFile, showFileDropdown]);

  return {
    showFileDropdown,
    isFileDropdownLoading,
    filteredFiles,
    selectedFileIndex,
    mentionPaths: fileMentions,
    selectFile,
    setCursorPosition,
    handleFileMentionsKeyDown,
  };
}
