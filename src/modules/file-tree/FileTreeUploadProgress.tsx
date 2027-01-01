import { Progress } from 'glisse';
import { CheckCircle2, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { FileTreeUploadProgressState } from '@/shared/types';
import { FailureNotice } from '@/shared/ui/FailureNotice';

type FileTreeUploadProgressProps = {
  upload: FileTreeUploadProgressState | null;
  onDismiss: () => void;
  onRefresh: () => void;
};

/** FileTree keeps failed uploads visible until dismissed and never repeats a write on retry. */
export default function FileTreeUploadProgress({ upload, onDismiss, onRefresh }: FileTreeUploadProgressProps) {
  const { t } = useTranslation();
  if (!upload) return null;

  if (upload.status === 'error') {
    return (
      <div className="max-h-[40%] overflow-auto p-2">
        <FailureNotice compact title={t('fileTree.uploadFailed')} details={upload.error}
          onDismiss={onDismiss} onRetry={onRefresh} retryLabel={t('fileTree.refresh')} />
      </div>
    );
  }

  const uploading = upload.status === 'uploading';
  const title = t(uploading ? 'fileTree.uploadingFiles' : 'fileTree.uploadComplete');
  const Icon = uploading ? Upload : CheckCircle2;
  return (
    <div className="space-y-2 border-b border-border px-3 py-3 text-sm">
      <div className="flex items-center gap-2">
        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span role="status" className="min-w-0 flex-1 truncate">{title}</span>
        <span dir="ltr" className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {uploading ? `${upload.progress}%` : `${upload.uploadedCount ?? upload.fileCount} / ${upload.fileCount}`}
        </span>
      </div>
      {upload.fileName && <p className="truncate text-xs text-muted-foreground">{upload.fileName}</p>}
      {uploading && <Progress aria-label={title} value={upload.progress} max={100} />}
    </div>
  );
}
