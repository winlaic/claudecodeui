import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';

import { api } from '@/shared/api';
import type { ComposerEditorHandle, ComposerEditorKeyEvent, Project } from '@/shared/types';

type ProjectFileNode = {
  name: string;
  type: 'file' | 'directory';
  path?: string;
  children?: ProjectFileNode[];
};

export type MentionableFile = {
  name: string;
  path: string;
  relativePath?: string;
};

type UseFileMentionsOptions = {
  selectedProject: Project | null;
  input: string;
  setInput: Dispatch<SetStateAction<string>>;
  editorRef: RefObject<ComposerEditorHandle | null>;
};

const flattenFileTree = (files: ProjectFileNode[], basePath = ''): MentionableFile[] => {
  let flattened: MentionableFile[] = [];

  files.forEach((file) => {
    const fullPath = basePath ? `${basePath}/${file.name}` : file.name;
    if (file.type === 'directory' && file.children) {
      flattened = flattened.concat(flattenFileTree(file.children, fullPath));
      return;
    }

    if (file.type === 'file') {
      flattened.push({
        name: file.name,
        path: fullPath,
        relativePath: file.path,
      });
    }
  });

  return flattened;
};

// True when both flattened lists hold the same files in the same order.
const haveSameFiles = (left: MentionableFile[], right: MentionableFile[]) =>
  left.length === right.length &&
  left.every(
    (file, index) => file.path === right[index].path && file.relativePath === right[index].relativePath,
  );

export function useFileMentions({ selectedProject, input, setInput, editorRef }: UseFileMentionsOptions) {
  const projectId = selectedProject?.projectId;
  const [fileList, setFileList] = useState<MentionableFile[]>([]);
  const [fileMentions, setFileMentions] = useState<string[]>([]);
  const [filteredFiles, setFilteredFiles] = useState<MentionableFile[]>([]);
  const [showFileDropdown, setShowFileDropdown] = useState(false);
  const [selectedFileIndex, setSelectedFileIndex] = useState(-1);
  const [cursorPosition, setCursorPosition] = useState(0);
  const [atSymbolPosition, setAtSymbolPosition] = useState(-1);
  // The file-list request still in flight. Starting a new one aborts it, so an
  // older response can never overwrite a newer list.
  const fileListRequestRef = useRef<AbortController | null>(null);

  const loadProjectFiles = useCallback(async (targetProjectId: string) => {
    fileListRequestRef.current?.abort();
    const abortController = new AbortController();
    fileListRequestRef.current = abortController;

    try {
      // File list is keyed by DB projectId now; the backend resolves it to
      // the project's path before reading.
      const response = await api.getFiles(targetProjectId, {
        signal: abortController.signal,
      });
      if (!response.ok) {
        return;
      }

      const files = (await response.json()) as ProjectFileNode[];
      if (abortController.signal.aborted) {
        return;
      }
      const nextFileList = flattenFileTree(files);
      // Keeping the same array when nothing changed stops the filter effect
      // below from re-running and resetting the highlighted row.
      setFileList((previousFileList) =>
        haveSameFiles(previousFileList, nextFileList) ? previousFileList : nextFileList,
      );
    } catch (error) {
      // Ignore aborts from newer requests and rapid project switches; we only care about the latest request.
      if ((error as { name?: string })?.name === 'AbortError') {
        return;
      }
      console.error('Error fetching files:', error);
    }
  }, []);

  useEffect(() => {
    const fetchProjectFiles = async () => {
      setFileList([]);
      setFilteredFiles([]);
      if (!projectId) {
        return;
      }

      await loadProjectFiles(projectId);
    };

    fetchProjectFiles();
    return () => {
      fileListRequestRef.current?.abort();
    };
  }, [projectId, loadProjectFiles]);

  // Files keep appearing after the list above was loaded (uploads, agent edits,
  // the terminal, git checkouts) and nothing tells the composer about them, so
  // the list is refetched each time the `@` dropdown opens. The dropdown stays
  // open while the query is typed, so this is one request per `@`, not one per
  // keystroke, and the previous list stays visible until the response lands.
  useEffect(() => {
    const refreshProjectFiles = async () => {
      if (!showFileDropdown || !projectId) {
        return;
      }

      await loadProjectFiles(projectId);
    };

    refreshProjectFiles();
  }, [showFileDropdown, projectId, loadProjectFiles]);

  useEffect(() => {
    const boundary = editorRef.current?.getCompletionBoundary(cursorPosition) ?? 0;
    const textBeforeCursor = input.slice(boundary, cursorPosition);
    const relativeAt = textBeforeCursor.lastIndexOf('@');
    const lastAtIndex = relativeAt < 0 ? -1 : relativeAt + boundary;

    if (lastAtIndex === -1) {
      setShowFileDropdown(false);
      setAtSymbolPosition(-1);
      return;
    }

    const textAfterAt = textBeforeCursor.slice(relativeAt + 1);
    if (textAfterAt.includes(' ')) {
      setShowFileDropdown(false);
      setAtSymbolPosition(-1);
      return;
    }

    setAtSymbolPosition(lastAtIndex);
    setShowFileDropdown(true);
    setSelectedFileIndex(-1);

    const matchingFiles = fileList
      .filter(
        (file) =>
          file.name.toLowerCase().includes(textAfterAt.toLowerCase()) ||
          file.path.toLowerCase().includes(textAfterAt.toLowerCase()),
      )
      .slice(0, 10);

    setFilteredFiles(matchingFiles);
  }, [input, cursorPosition, fileList, editorRef]);

  const selectFile = useCallback(
    (file: MentionableFile) => {
      const textBeforeAt = input.slice(0, atSymbolPosition);
      const textAfterAtQuery = input.slice(atSymbolPosition);
      const spaceIndex = textAfterAtQuery.indexOf(' ');
      const textAfterQuery = spaceIndex !== -1 ? textAfterAtQuery.slice(spaceIndex) : '';

      const newInput = `${textBeforeAt}${file.path} ${textAfterQuery}`;
      const newCursorPosition = textBeforeAt.length + file.path.length + 1;

      if (editorRef.current && !editorRef.current.isFocused()) {
        editorRef.current.focus();
      }

      setInput(newInput);
      setCursorPosition(newCursorPosition);
      setFileMentions((previousMentions) =>
        previousMentions.includes(file.path) ? previousMentions : [...previousMentions, file.path],
      );

      setShowFileDropdown(false);
      setAtSymbolPosition(-1);

      if (!editorRef.current) {
        return;
      }

      requestAnimationFrame(() => {
        if (!editorRef.current) {
          return;
        }
        editorRef.current.setSelection(newCursorPosition, newCursorPosition);
        if (!editorRef.current.isFocused()) {
          editorRef.current.focus();
        }
      });
    },
    [input, atSymbolPosition, editorRef, setInput],
  );

  const handleFileMentionsKeyDown = useCallback(
    (event: ComposerEditorKeyEvent): boolean => {
      if (!showFileDropdown) {
        return false;
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        // The caret is still inside the `@` query, so a refetch landing after
        // this would re-open the dropdown (or first show it, when nothing
        // matched yet) and take the next Enter. Drop it; re-opening the
        // dropdown fetches again.
        fileListRequestRef.current?.abort();
        setShowFileDropdown(false);
        return true;
      }

      if (filteredFiles.length === 0) {
        return false;
      }

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSelectedFileIndex((previousIndex) =>
          previousIndex < filteredFiles.length - 1 ? previousIndex + 1 : 0,
        );
        return true;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSelectedFileIndex((previousIndex) =>
          previousIndex > 0 ? previousIndex - 1 : filteredFiles.length - 1,
        );
        return true;
      }

      if (event.key === 'Tab' || event.key === 'Enter') {
        event.preventDefault();
        if (selectedFileIndex >= 0) {
          selectFile(filteredFiles[selectedFileIndex]);
        } else if (filteredFiles.length > 0) {
          selectFile(filteredFiles[0]);
        }
        return true;
      }

      return false;
    },
    [showFileDropdown, filteredFiles, selectedFileIndex, selectFile],
  );

  return {
    showFileDropdown,
    filteredFiles,
    selectedFileIndex,
    mentionPaths: fileMentions,
    selectFile,
    setCursorPosition,
    handleFileMentionsKeyDown,
  };
}
