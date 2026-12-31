import { useCallback } from 'react';

import { api } from '@/shared/api';
import type { ImageVariant } from '@/shared/api';
import type { ChatImage } from '@/shared/types';
import { useTranscriptSessionId } from '@/modules/chat/context/TranscriptSessionContext';

function normalizeImagePath(imagePath?: string): string | undefined {
  if (!imagePath?.startsWith('file:')) return imagePath;
  try {
    const url = new URL(imagePath);
    return !url.hostname || url.hostname === 'localhost'
      ? decodeURIComponent(url.pathname).replace(/^\/([a-z]:\/)/i, '$1') : imagePath;
  } catch { return imagePath; }
}

/** Resolve the same authenticated source for chat thumbnails and offscreen gallery entries. */
export function useChatImageLoader(image?: ChatImage, projectId?: string | null, preferFile = false) {
  const sessionId = useTranscriptSessionId();
  const inline = image?.data;
  const imagePath = normalizeImagePath(image?.path);
  const nativeTurnId = image?.nativeSource?.turnId;
  const nativeItemId = image?.nativeSource?.itemId;
  const loadVariant = useCallback(async (variant: ImageVariant, signal: AbortSignal): Promise<Response | null> => {
    if (inline || !imagePath) return null;
    const filename = imagePath.split(/[\\/]/).pop() || '';
    const fileRequests = projectId ? [() => api.readFileBlob(projectId, imagePath, { signal }, variant)] : [];
    const requests = nativeTurnId && nativeItemId && sessionId
      ? [() => api.sessionHistory.viewedImage(sessionId, nativeTurnId, nativeItemId, { signal }, variant)]
      : preferFile ? fileRequests : [() => api.assets.image(filename, { signal }, variant), ...fileRequests];
    for (const request of requests) {
      try {
        const response = await request();
        if (response.ok) return response;
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error;
      }
    }
    return null;
  }, [inline, imagePath, nativeItemId, nativeTurnId, preferFile, projectId, sessionId]);

  const alt = image?.name || image?.path?.split(/[\\/]/).pop() || 'Attached image';
  return { alt, imagePath, loadVariant: inline ? undefined : loadVariant };
}
