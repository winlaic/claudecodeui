import { useCallback } from 'react';

import { ImageLightbox } from '@/shared/ui/ImageLightbox';
import { api } from '@/shared/api';
import type { ImageVariant } from '@/shared/api';
import type { FileTreeImageSelection } from '@/shared/types';

/** Rendered by FileTree with the same viewer used for chat images. */
export default function ImageViewer({ file, onClose }: { file: FileTreeImageSelection; onClose: () => void }) {
  const loadVariant = useCallback((variant: ImageVariant, signal: AbortSignal) =>
    api.readFileBlob(file.projectId, file.path, { signal }, variant), [file.projectId, file.path]);
  return <ImageLightbox key={`${file.projectId}:${file.path}`} alt={file.name} loadVariant={loadVariant} onClose={onClose} />;
}
