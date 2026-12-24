import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ImageLightbox } from '@/shared/ui/ImageLightbox';
import { api } from '@/shared/api';
import type { ImageVariant } from '@/shared/api';
import type { ChatImage } from '@/shared/types';
import { useTranscriptSessionId } from '@/modules/chat/context/TranscriptSessionContext';

type ChatMessageImagesProps = {
  images: ChatImage[];
  projectId?: string | null;
  variant?: 'attachment' | 'preview';
};

function normalizeImagePath(imagePath?: string): string | undefined {
  if (!imagePath?.startsWith('file:')) return imagePath;
  try {
    const url = new URL(imagePath);
    return !url.hostname || url.hostname === 'localhost'
      ? decodeURIComponent(url.pathname).replace(/^\/([a-z]:\/)/i, '$1') : imagePath;
  } catch { return imagePath; }
}

/**
 * Resolves one chat image to a displayable src. Inline data URLs are used
 * directly; path-based attachments are fetched as blobs (a bare <img src>
 * cannot carry the auth header) — first from the global assets route
 * (`~/.cloudcli/assets`), then from the project files route as a fallback for
 * older attachments. Native previews read the provider's original record,
 * addressed by session, turn and item, without another persistent image store.
 */
function useChatImageSrc(image: ChatImage, projectId?: string | null, preferFile = false): {
  src: string | null;
  failed: boolean;
  onError: () => void;
  loadVariant?: (variant: ImageVariant, signal: AbortSignal) => Promise<Response | null>;
} {
  const sessionId = useTranscriptSessionId();
  // Keep authenticated media alive as an object URL until this image unmounts.
  const [src, setSrc] = useState<string | null>(image.data || null);
  // Covers missing source files, failed requests and browser image decode failures.
  const [failed, setFailed] = useState(false);
  const imagePath = normalizeImagePath(image.path);
  const nativeTurnId = image.nativeSource?.turnId;
  const nativeItemId = image.nativeSource?.itemId;
  const loadVariant = useCallback(async (variant: ImageVariant, signal: AbortSignal): Promise<Response | null> => {
    if (image.data || !imagePath) return null;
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
  }, [image.data, imagePath, nativeItemId, nativeTurnId, preferFile, projectId, sessionId]);

  useEffect(() => {
    if (image.data) {
      setSrc(image.data);
      setFailed(false);
      return;
    }

    if (!imagePath) {
      setSrc(null);
      setFailed(true);
      return;
    }

    let objectUrl: string | null = null;
    const controller = new AbortController();

    const load = async () => {
      setSrc(null);
      setFailed(false);
      try {
        const response = await loadVariant('preview', controller.signal);
        if (!response) { setFailed(true); return; }
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
        setFailed(true);
      }
    };

    void load();

    return () => {
      controller.abort();
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [image.data, imagePath, loadVariant]);

  return { src, failed, onError: () => setFailed(true), loadVariant: image.data ? undefined : loadVariant };
}

function ChatMessageImage({ image, projectId, preview }: { image: ChatImage; projectId?: string | null; preview: boolean }) {
  const { t } = useTranslation();
  const { src, failed, onError, loadVariant } = useChatImageSrc(image, projectId, preview);
  // The lightbox is opened only when the user activates a loaded thumbnail.
  const [expanded, setExpanded] = useState(false);
  const alt = image.name || image.path?.split(/[\\/]/).pop() || 'Attached image';

  if (failed) {
    if (preview) {
      return <div role="status" className="max-w-full py-1 text-xs text-muted-foreground" title={image.path}>
        <span>{t('chat:tools.notices.imageUnavailable')}</span>
        <span className="mt-0.5 block break-all text-[11px] opacity-70">{alt}</span>
      </div>;
    }
    return (
      <div className="flex h-28 w-28 items-center justify-center rounded-xl border border-border/50 bg-muted px-2 text-center text-[10px] text-muted-foreground">
        {alt}
      </div>
    );
  }

  if (!src) {
    return <div className="h-28 w-28 animate-pulse rounded-xl border border-border/50 bg-muted" />;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setExpanded(true)}
        aria-label={t('chat:misc.expandImage', { name: alt })}
        className="block max-w-full overflow-hidden rounded-xl border border-border/50 focus:outline-none focus:ring-2 focus:ring-primary/60"
      >
        <img
          src={src}
          alt={alt}
          onError={onError}
          className={preview ? 'max-h-60 max-w-full cursor-zoom-in object-contain' : 'h-28 w-28 cursor-zoom-in object-cover transition-transform duration-200 hover:scale-105'}
        />
      </button>
      {expanded && <ImageLightbox src={src} alt={alt} loadVariant={loadVariant} onClose={() => setExpanded(false)} />}
    </>
  );
}

/**
 * Image attachments for a user turn, rendered claude.ai-style: standalone
 * rounded square cards shown above the message bubble. Each thumbnail
 * expands to a fullscreen lightbox on click.
 *
 * Rendered by chat's MessageComponent for user attachments and native image-view notices.
 */
export default function ChatMessageImages({ images, projectId, variant = 'attachment' }: ChatMessageImagesProps) {
  if (!images || images.length === 0) {
    return null;
  }

  return (
    <div className={`flex flex-wrap gap-2 ${variant === 'preview' ? 'justify-start' : 'justify-end'}`}>
      {images.map((image, index) => (
        <ChatMessageImage key={image.path || image.name || index} image={image} projectId={projectId} preview={variant === 'preview'} />
      ))}
    </div>
  );
}
