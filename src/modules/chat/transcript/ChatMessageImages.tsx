import { useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { Check, Loader2, X } from 'lucide-react';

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

/**
 * Fullscreen image overlay in the claude.ai style: dark backdrop, centered
 * image, closes on backdrop click, close button, or Escape.
 *
 * Used by chat's ChatMessageImages and ComposerAttachment to expand a
 * thumbnail to full size.
 */
export function ImageLightbox({ src, alt, onClose, loadVariant }: {
  src: string;
  alt: string;
  onClose: () => void;
  loadVariant?: (variant: ImageVariant, signal: AbortSignal) => Promise<Response | null>;
}) {
  const { t } = useTranslation();
  const [displaySrc, setDisplaySrc] = useState(src);
  const [canLoadOriginal, setCanLoadOriginal] = useState(Boolean(loadVariant));
  const [isOriginal, setIsOriginal] = useState(false);
  const [loadingOriginal, setLoadingOriginal] = useState(false);
  const [originalError, setOriginalError] = useState(false);
  const originalUrl = useRef<string | null>(null);
  const originalRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    setDisplaySrc(src);
    setIsOriginal(false);
    setOriginalError(false);
    if (!loadVariant) { setCanLoadOriginal(false); return; }
    const controller = new AbortController();
    let compressedUrl: string | null = null;
    void loadVariant('compressed', controller.signal).then(async response => {
      if (!response || controller.signal.aborted) { setCanLoadOriginal(false); return; }
      setCanLoadOriginal(response.headers.get('X-Image-Variant') !== 'original');
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      compressedUrl = URL.createObjectURL(blob);
      setDisplaySrc(compressedUrl);
    }).catch(() => { if (!controller.signal.aborted) setCanLoadOriginal(false); });
    return () => {
      controller.abort();
      if (compressedUrl) URL.revokeObjectURL(compressedUrl);
      originalRequest.current?.abort();
      if (originalUrl.current) URL.revokeObjectURL(originalUrl.current);
      originalUrl.current = null;
    };
  }, [loadVariant, src]);

  const loadOriginal = async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!loadVariant || loadingOriginal || isOriginal) return;
    const controller = new AbortController();
    originalRequest.current = controller;
    setLoadingOriginal(true);
    setOriginalError(false);
    try {
      const response = await loadVariant('original', controller.signal);
      if (!response?.ok) throw new Error('Image unavailable');
      const url = URL.createObjectURL(await response.blob());
      if (controller.signal.aborted) { URL.revokeObjectURL(url); return; }
      originalUrl.current = url;
      setDisplaySrc(originalUrl.current);
      setIsOriginal(true);
    } catch {
      if (!controller.signal.aborted) setOriginalError(true);
    } finally {
      if (!controller.signal.aborted) setLoadingOriginal(false);
      if (originalRequest.current === controller) originalRequest.current = null;
    }
  };
  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={alt}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label={t('chat:misc.closeImagePreview')}
        className="absolute right-4 top-4 rounded-full bg-white/10 p-2 text-white transition-colors hover:bg-white/20"
      >
        <X className="h-5 w-5" />
      </button>
      <img
        src={displaySrc}
        alt={alt}
        onClick={(event) => event.stopPropagation()}
        className="max-h-[90vh] max-w-[92vw] rounded-lg object-contain shadow-2xl"
      />
      {canLoadOriginal && <button type="button" onClick={loadOriginal} disabled={loadingOriginal || isOriginal}
        className="absolute bottom-5 left-5 inline-flex min-h-10 items-center gap-2 rounded-full border border-white/15 bg-black/45 px-4 text-sm font-medium text-white shadow-lg backdrop-blur-md transition-colors hover:bg-black/65 disabled:cursor-default disabled:opacity-80">
        {loadingOriginal ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : isOriginal ? <Check className="h-4 w-4" aria-hidden /> : null}
        {loadingOriginal ? t('chat:misc.loadingOriginalImage') : isOriginal ? t('chat:misc.originalImageLoaded') : originalError ? t('chat:misc.originalImageLoadFailed') : t('chat:misc.loadOriginalImage')}
      </button>}
    </div>,
    document.body,
  );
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
