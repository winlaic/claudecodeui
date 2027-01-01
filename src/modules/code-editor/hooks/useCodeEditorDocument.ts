import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { api, readApiJson } from '@/shared/api';
import type { CodeEditorFile } from '@/shared/types';
import { downloadBlob } from '@/shared/utils';
import { isBinaryFile } from '@/modules/code-editor/utils/binaryFile';
import { getPreviewKind } from '@/modules/code-editor/utils/previewableFile';

type UseCodeEditorDocumentParams = {
  file: CodeEditorFile;
  projectPath?: string;
};

type DocumentLoad = { status: 'loading' } | { status: 'failed'; error: Error } | { status: 'ready'; generation: number };

// CodeMirror reports its document with LF line endings whatever the file used,
// so a CRLF file would look edited from the first keystroke (and stay "edited"
// after an undo) unless both sides of the comparison are normalised.
const normalizeLineEndings = (text: string) => text.replace(/\r\n?/g, '\n');

export const useCodeEditorDocument = ({ file, projectPath }: UseCodeEditorDocumentParams) => {
  const [content, setContent] = useState('');
  // The text as last loaded from disk or written back by a save. The buffer is
  // compared against it to tell whether closing or switching files would
  // discard edits; nothing else in the app knows that baseline.
  const [savedContent, setSavedContent] = useState('');
  // Only a completed read of this generation can authorize a save or a text download.
  const [load, setLoad] = useState<DocumentLoad>({ status: 'loading' });
  // Retry the same path without closing the editor or changing the selected file.
  const [attempt, setAttempt] = useState(0);
  const loading = load.status === 'loading';
  const loadError = load.status === 'failed' ? load.error : null;
  const loadedGeneration = load.status === 'ready' ? load.generation : null;
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveError, setSaveError] = useState<Error | null>(null);
  const [isBinary, setIsBinary] = useState(false);
  // Some binaries (images, PDFs, audio, video) can be rendered natively, so the
  // editor shows an inline preview instead of the generic binary placeholder.
  const previewKind = getPreviewKind(file.name);
  // `fileProjectId` is the DB primary key passed down from the editor sidebar;
  // the fallback to `projectPath` preserves older callers that didn't yet
  // propagate the identifier.
  const fileProjectId = file.projectId ?? projectPath;
  const filePath = file.path;
  const fileName = file.name;
  const fileDiffNewString = file.diffInfo?.new_string;
  const fileDiffOldString = file.diffInfo?.old_string;
  // Counts the loads this editor has performed. A read or save still in flight
  // when another file is opened belongs to the previous file and must not land
  // on the new one's buffer, baseline or save state.
  const loadGenerationRef = useRef(0);

  // Invalidate old keyboard and toolbar actions before painting a new file.
  useLayoutEffect(() => {
    const generation = ++loadGenerationRef.current;
    const applyLoadedContent = (text: string, binary = false) => {
      if (loadGenerationRef.current !== generation) return;
      setContent(text);
      setSavedContent(text);
      setIsBinary(binary);
      setLoad({ status: 'ready', generation });
    };

    const loadFileContent = async () => {
      setSaving(false);
      setSaveSuccess(false);
      setSaveError(null);
      try {
        if (previewKind || isBinaryFile(fileName)) {
          applyLoadedContent('', !previewKind);
          return;
        }
        if (typeof fileDiffNewString === 'string' && typeof fileDiffOldString === 'string') {
          applyLoadedContent(fileDiffNewString);
          return;
        }
        setLoad({ status: 'loading' });
        setContent('');
        setSavedContent('');
        setIsBinary(false);
        if (!fileProjectId) throw new Error('Missing project identifier');

        const response = await api.readFile(fileProjectId, filePath);
        const data = await readApiJson<{ content?: unknown; isBinary?: unknown; error?: unknown }>(response);
        if (data.isBinary === true) {
          applyLoadedContent('', true);
        } else if (!data.error && typeof data.content === 'string' && (data.isBinary === undefined || data.isBinary === false)) {
          applyLoadedContent(data.content);
        } else {
          throw new Error('INVALID_RESPONSE');
        }
      } catch (error) {
        if (loadGenerationRef.current === generation) {
          setLoad({ status: 'failed', error: error instanceof Error ? error : new Error(String(error)) });
        }
      }
    };

    void loadFileContent();
    return () => { loadGenerationRef.current = generation + 1; };
  }, [attempt, file.diffInfo, fileDiffNewString, fileDiffOldString, fileName, filePath, fileProjectId, previewKind]);

  const canEdit = loadedGeneration !== null && !previewKind && !isBinary;
  const handleSave = useCallback(async () => {
    // Preview-only and binary files have no editable text buffer; never write
    // them back (e.g. via Cmd/Ctrl+S) or we'd corrupt the file on disk.
    if (!canEdit || saving || loadedGeneration !== loadGenerationRef.current) {
      return;
    }

    const saveGeneration = loadGenerationRef.current;
    const isStaleSave = () => loadGenerationRef.current !== saveGeneration;

    setSaving(true);
    setSaveSuccess(false);
    setSaveError(null);

    try {
      if (!fileProjectId) {
        throw new Error('Missing project identifier');
      }

      const response = await api.saveFile(fileProjectId, filePath, content);

      const result = await readApiJson<{ error?: unknown }>(response);
      if (typeof result !== 'object' || Array.isArray(result) || result.error) throw new Error('INVALID_RESPONSE');

      // Another file loaded while this write was in flight: it owns the buffer,
      // the baseline and the save state now.
      if (isStaleSave()) {
        return;
      }

      // Baseline is the text that was actually sent: anything typed while the
      // request was in flight is still unsaved.
      setSavedContent(content);
      setSaveSuccess(true);
      setTimeout(() => { if (!isStaleSave()) setSaveSuccess(false); }, 2000);
    } catch (error) {
      if (!isStaleSave()) {
        setSaveError(error instanceof Error ? error : new Error(String(error)));
      }
    } finally {
      if (!isStaleSave()) {
        setSaving(false);
      }
    }
  }, [canEdit, content, filePath, fileProjectId, loadedGeneration, saving]);

  const handleDownload = useCallback(() => {
    if (!canEdit || loadedGeneration !== loadGenerationRef.current) return;
    downloadBlob(new Blob([content], { type: 'text/plain' }), file.name);
  }, [canEdit, content, file.name, loadedGeneration]);

  // Binary files have no text buffer, so the bytes come from the raw content
  // endpoint (the one the Files tab downloads through) rather than `content`.
  // Rejects on failure so the caller can show it.
  const handleDownloadOriginal = useCallback(async () => {
    if (!fileProjectId) {
      throw new Error('Missing project identifier');
    }

    const response = await api.readFileBlob(fileProjectId, filePath);
    if (!response.ok) {
      throw new Error(`Failed to download file (${response.status})`);
    }

    downloadBlob(await response.blob(), fileName);
  }, [fileName, filePath, fileProjectId]);

  // The baseline only changes on load and save, so it is not re-normalised on
  // every keystroke.
  const normalizedSavedContent = useMemo(() => normalizeLineEndings(savedContent), [savedContent]);

  // Keep confirmed edits distinct from loading, failed and preview-only files.
  const hasUnsavedChanges = useMemo(
    () => (
      canEdit
      && content !== savedContent
      && normalizeLineEndings(content) !== normalizedSavedContent
    ),
    [canEdit, content, normalizedSavedContent, savedContent],
  );

  return {
    content,
    setContent,
    loading,
    loadError,
    retryLoad: () => setAttempt(value => value + 1),
    saving,
    saveSuccess,
    saveError,
    isBinary,
    previewKind,
    fileProjectId,
    hasUnsavedChanges,
    handleSave,
    handleDownload,
    handleDownloadOriginal,
  };
};
