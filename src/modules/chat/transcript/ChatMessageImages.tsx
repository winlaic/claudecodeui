import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { TranscriptImageButton } from '@/modules/chat/transcript/TranscriptImageGallery';
import { useChatImageLoader } from '@/modules/chat/hooks/useChatImageLoader';
import type { ChatImage } from '@/shared/types';

type ChatMessageImagesProps = {
  images: ChatImage[];
  projectId?: string | null;
  variant?: 'attachment' | 'preview';
};

function useChatImageSrc(image: ChatImage, projectId?: string | null, preferFile = false) {
  const { alt, imagePath, loadVariant } = useChatImageLoader(image, projectId, preferFile);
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

    if (!imagePath || !loadVariant) {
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

  return { src, alt, failed, onError: () => setFailed(true), loadVariant };
}

function ChatMessageImage({ image, projectId, preview, index }: { index: number; image: ChatImage; projectId?: string | null; preview: boolean }) {
  const { t } = useTranslation();
  const { src, alt, failed, onError, loadVariant } = useChatImageSrc(image, projectId, preview);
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
    return <div data-image-index={index} className="h-28 w-28 animate-pulse rounded-xl border border-border/50 bg-muted" />;
  }

  return (
    <TranscriptImageButton src={src} alt={alt} loadVariant={loadVariant} index={index}
      className="block max-w-full overflow-hidden rounded-xl border border-border/50 focus:outline-none focus:ring-2 focus:ring-primary/60"
    >
      <img
        src={src}
        alt={alt}
        onError={onError}
        className={preview ? 'max-h-60 max-w-full cursor-zoom-in object-contain' : 'h-28 w-28 cursor-zoom-in object-cover transition-transform duration-200 hover:scale-105'}
      />
    </TranscriptImageButton>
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
        <ChatMessageImage key={`${index}:${image.path || image.name}`} index={index} image={image} projectId={projectId} preview={variant === 'preview'} />
      ))}
    </div>
  );
}
