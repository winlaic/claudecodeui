import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

import { api } from '@/shared/api';
import type { ChatImage } from '@/shared/types';
import { useTranscriptSessionId } from '@/modules/chat/context/TranscriptSessionContext';

type ChatMessageImagesProps = {
  images: ChatImage[];
  projectId?: string | null;
  variant?: 'attachment' | 'preview';
};

/**
 * Resolves one chat image to a displayable src. Inline data URLs are used
 * directly; path-based attachments are fetched as blobs (a bare <img src>
 * cannot carry the auth header) — first from the global assets route
 * (`~/.cloudcli/assets`), then from the project files route as a fallback for
 * older attachments. Native previews read the provider's original record,
 * addressed by session, turn and item, without another persistent image store.
 */
function useChatImageSrc(image: ChatImage, projectId?: string | null, preferFile = false): { src: string | null; failed: boolean; onError: () => void } {
  const sessionId = useTranscriptSessionId();
  // Keep authenticated media alive as an object URL until this image unmounts.
  const [src, setSrc] = useState<string | null>(image.data || null);
  // Covers missing source files, failed requests and browser image decode failures.
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (image.data) {
      setSrc(image.data);
      setFailed(false);
      return;
    }

    let imagePath = image.path;
    // Compatibility with existing native notices emitted before snapshots:
    // file URIs encode spaces and non-ASCII names; file-tree expects a path.
    if (imagePath?.startsWith('file:')) {
      try {
        const url = new URL(imagePath);
        if (!url.hostname || url.hostname === 'localhost') {
          imagePath = decodeURIComponent(url.pathname).replace(/^\/([a-z]:\/)/i, '$1');
        }
      } catch { /* The failed request will use the normal unavailable state. */ }
    }
    if (!imagePath) {
      setSrc(null);
      setFailed(true);
      return;
    }

    const filename = imagePath.split(/[\\/]/).pop() || '';
    let objectUrl: string | null = null;
    const controller = new AbortController();

    const assetRequest = () => api.assets.image(filename, { signal: controller.signal });
    const fileRequests = projectId
        ? [() => api.readFileBlob(projectId, imagePath, { signal: controller.signal })]
        : [];
    // Native files never fall back to an unrelated upload with the same name.
    // Recorded views are resolved by the backend from Codex's own history.
    const nativeSource = image.nativeSource;
    const candidateRequests = nativeSource && sessionId
      ? [() => api.sessionHistory.viewedImage(sessionId, nativeSource.turnId, nativeSource.itemId, { signal: controller.signal })]
      : preferFile ? fileRequests : [assetRequest, ...fileRequests];

    const load = async () => {
      setSrc(null);
      setFailed(false);
      for (const requestCandidate of candidateRequests) {
        try {
          const response = await requestCandidate();
          if (!response.ok) {
            continue;
          }
          const blob = await response.blob();
          if (controller.signal.aborted) return;
          objectUrl = URL.createObjectURL(blob);
          setSrc(objectUrl);
          return;
        } catch (error) {
          if (error instanceof Error && error.name === 'AbortError') {
            return;
          }
        }
      }
      setSrc(null);
      setFailed(true);
    };

    void load();

    return () => {
      controller.abort();
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [image.data, image.path, image.nativeSource?.turnId, image.nativeSource?.itemId, sessionId, projectId, preferFile]);

  return { src, failed, onError: () => setFailed(true) };
}

/**
 * Fullscreen image overlay in the claude.ai style: dark backdrop, centered
 * image, closes on backdrop click, close button, or Escape.
 *
 * Used by chat's ChatMessageImages and ComposerAttachment to expand a
 * thumbnail to full size.
 */
export function ImageLightbox({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  const { t } = useTranslation();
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
        src={src}
        alt={alt}
        onClick={(event) => event.stopPropagation()}
        className="max-h-[90vh] max-w-[92vw] rounded-lg object-contain shadow-2xl"
      />
    </div>,
    document.body,
  );
}

function ChatMessageImage({ image, projectId, preview }: { image: ChatImage; projectId?: string | null; preview: boolean }) {
  const { t } = useTranslation();
  const { src, failed, onError } = useChatImageSrc(image, projectId, preview);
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
      {expanded && <ImageLightbox src={src} alt={alt} onClose={() => setExpanded(false)} />}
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
