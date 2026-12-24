import { useEffect, useRef, useState } from 'react';
import { Button, Modal, Spinner } from 'glisse';
import { Check, Expand, ImageOff, Minus, Plus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { ImageVariant } from '@/shared/api';
import { useImageViewport } from '@/shared/hooks/useImageViewport';
import '@/shared/ui/ImageLightbox.css';

/** Shared by chat attachments, Agent/Markdown images and file-tree previews. */
export function ImageLightbox({ src, alt, onClose, loadVariant }: {
  src?: string;
  alt: string;
  onClose: () => void;
  loadVariant?: (variant: ImageVariant, signal: AbortSignal) => Promise<Response | null>;
}) {
  const { t } = useTranslation();
  // A thumbnail stays visible while the compressed fullscreen image arrives.
  const [displaySrc, setDisplaySrc] = useState(src);
  // The response identifies formats that already arrived at original quality.
  const [canLoadOriginal, setCanLoadOriginal] = useState(Boolean(loadVariant));
  // Retain original-quality status until this image is closed or changed.
  const [isOriginal, setIsOriginal] = useState(false);
  // Original transfers have an explicit loading state to prevent duplicate requests.
  const [loadingOriginal, setLoadingOriginal] = useState(false);
  // Keep a failed original request retryable without losing the displayed image.
  const [originalError, setOriginalError] = useState(false);
  // Includes network and decode failures for viewers opened without a thumbnail.
  const [failed, setFailed] = useState(false);
  const originalUrl = useRef<string | null>(null);
  const originalRequest = useRef<AbortController | null>(null);
  const { stageRef, imageRef, view, reset, zoom, stageProps, wasDragged } = useImageViewport(src || alt);
  const backdropPress = useRef(false);

  useEffect(() => {
    setDisplaySrc(src);
    setCanLoadOriginal(Boolean(loadVariant));
    setIsOriginal(false);
    setLoadingOriginal(false);
    setOriginalError(false);
    setFailed(false);
    const controller = new AbortController();
    let compressedUrl: string | null = null;
    if (loadVariant) void loadVariant('compressed', controller.signal).then(async response => {
      if (controller.signal.aborted) return;
      if (!response?.ok) throw new Error('Image unavailable');
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      // A slower compressed transfer must never replace an already loaded original.
      if (originalUrl.current) return;
      setCanLoadOriginal(response.headers.get('X-Image-Variant') !== 'original');
      compressedUrl = URL.createObjectURL(blob);
      setDisplaySrc(compressedUrl);
    }).catch(() => {
      if (controller.signal.aborted) return;
      if (!src && !originalUrl.current) setFailed(true);
    });
    return () => {
      controller.abort();
      if (compressedUrl) URL.revokeObjectURL(compressedUrl);
      originalRequest.current?.abort();
      originalRequest.current = null;
      if (originalUrl.current) URL.revokeObjectURL(originalUrl.current);
      originalUrl.current = null;
    };
  }, [loadVariant, src]);

  const loadOriginal = async () => {
    if (!loadVariant || originalRequest.current || isOriginal) return;
    const controller = new AbortController();
    originalRequest.current = controller;
    setLoadingOriginal(true);
    setOriginalError(false);
    try {
      const response = await loadVariant('original', controller.signal);
      if (!response?.ok) throw new Error('Image unavailable');
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      originalUrl.current = URL.createObjectURL(blob);
      setDisplaySrc(originalUrl.current);
      setFailed(false);
      setIsOriginal(true);
    } catch {
      if (!controller.signal.aborted) setOriginalError(true);
    } finally {
      if (!controller.signal.aborted) setLoadingOriginal(false);
      if (originalRequest.current === controller) originalRequest.current = null;
    }
  };

  return <Modal open onOpenChange={open => { if (!open) onClose(); }} aria-label={alt} data-theme="dark" size="lg" className="image-lightbox">
    <Modal.Header>
      <Modal.Title>{alt}</Modal.Title>
      <Button icon={<X />} aria-label={t('chat:misc.closeImagePreview')} onClick={onClose} />
    </Modal.Header>
    <Modal.Body>
      <div ref={stageRef} className="image-lightbox-stage" {...stageProps}
        onPointerDown={event => { backdropPress.current = event.target === event.currentTarget; stageProps.onPointerDown(event); }}
        onClick={event => { if (backdropPress.current && event.target === event.currentTarget && !wasDragged()) onClose(); }}>
        {displaySrc && !failed ? <img ref={imageRef} src={displaySrc} alt={alt} draggable={false}
          onError={() => setFailed(true)} data-glisse-backdrop=""
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }} />
          : <div className="image-lightbox-status" role="status">
            {failed ? <><ImageOff aria-hidden /><p>{t('chat:tools.notices.imageUnavailable')}</p></> : <Spinner aria-label={t('common:status.loading')} />}
          </div>}
      </div>
    </Modal.Body>
    <Modal.Footer>
      {canLoadOriginal && <Button loading={loadingOriginal} disabled={isOriginal} icon={isOriginal ? <Check /> : undefined} onClick={loadOriginal}>
        {loadingOriginal ? t('chat:misc.loadingOriginalImage') : isOriginal ? t('chat:misc.originalImageLoaded') : originalError ? t('chat:misc.originalImageLoadFailed') : t('chat:misc.loadOriginalImage')}
      </Button>}
      <div className="image-lightbox-zoom" role="group" aria-label={t('chat:misc.imageZoom')}>
        <Button icon={<Minus />} aria-label={t('chat:misc.zoomOut')} disabled={!displaySrc || view.scale <= 1} onClick={() => zoom(view.scale / 1.5)} />
        <Button icon={<Expand />} aria-label={t('chat:misc.fitImage')} disabled={!displaySrc} onClick={reset} />
        <span className="image-lightbox-percentage">{Math.round(view.scale * 100)}%</span>
        <Button icon={<Plus />} aria-label={t('chat:misc.zoomIn')} disabled={!displaySrc || view.scale >= 8} onClick={() => zoom(view.scale * 1.5)} />
      </div>
    </Modal.Footer>
  </Modal>;
}
