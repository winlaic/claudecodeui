import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, Modal, Spinner } from 'glisse';
import { Check, ChevronLeft, ChevronRight, Expand, ImageOff, LocateFixed, Minus, Plus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { ImageGalleryNavigation } from '@/shared/types';
import type { ImageVariant } from '@/shared/api';
import { useImageViewport } from '@/shared/hooks/useImageViewport';
import '@/shared/ui/ImageLightbox.css';

/** Shared by chat attachments, Agent/Markdown images and file-tree previews. */
export function ImageLightbox({ src, alt, onClose, loadVariant, gallery }: {
  gallery?: ImageGalleryNavigation;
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
  // Count from the end so a newly prepended previous photo still changes the viewport key.
  const slide = gallery ? gallery.index - gallery.count : undefined;
  const { stageRef, imageRef, view, offset, reset, zoom, stageProps, wasDragged } = useImageViewport(slide ?? (src || alt), gallery);
  const adjacent = offset < 0 ? gallery?.previousSrc : gallery?.nextSrc;
  const previousIndex = useRef(slide);
  const backdropPress = useRef(false);

  useEffect(() => {
    if (!gallery || (gallery.count < 2 && !gallery.hasEarlier)) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
      event.preventDefault();
      event.stopPropagation();
      const target = gallery.index + (event.key === 'ArrowLeft' ? -1 : 1);
      if (target >= (gallery.hasEarlier ? -1 : 0) && target < gallery.count) gallery.onChange(target);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [gallery]);

  useLayoutEffect(() => {
    const before = previousIndex.current;
    previousIndex.current = slide;
    if (before === undefined || slide === undefined || before === slide) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    imageRef.current?.animate?.([{ translate: before > slide ? '20% 0' : '-20% 0', opacity: 0.6 },
      { translate: '0 0', opacity: 1 }], { duration: 185, easing: 'ease-out' });
  }, [slide, imageRef]);

  useLayoutEffect(() => {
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
  }, [loadVariant, src, slide]);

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
      {gallery && (gallery.count > 1 || gallery.hasEarlier) && <div className="image-lightbox-pages" dir="ltr">
        <Button icon={<ChevronLeft />} title={t('chat:misc.previousImage')} aria-label={t('chat:misc.previousImage')}
          loading={gallery.seeking} disabled={gallery.index === 0 && !gallery.hasEarlier} onClick={() => gallery.onChange(gallery.index - 1)} />
        <span aria-live="polite" aria-atomic="true">{gallery.index + 1} / {gallery.count}</span>
        <Button icon={<ChevronRight />} title={t('chat:misc.nextImage')} aria-label={t('chat:misc.nextImage')}
          disabled={gallery.index === gallery.count - 1} onClick={() => gallery.onChange(gallery.index + 1)} />
      </div>}
      <div className="image-lightbox-actions">
        {gallery && <Button icon={<LocateFixed />} title={t('chat:misc.locateImage')} aria-label={t('chat:misc.locateImage')} onClick={gallery.onLocate} />}
        <Button icon={<X />} aria-label={t('chat:misc.closeImagePreview')} onClick={onClose} />
      </div>
    </Modal.Header>
    <Modal.Body>
      <div ref={stageRef} className="image-lightbox-stage" {...stageProps}
        onPointerDown={event => { backdropPress.current = event.target === event.currentTarget; stageProps.onPointerDown(event); }}
        onClick={event => { if (backdropPress.current && event.target === event.currentTarget && !wasDragged()) onClose(); }}>
        {offset !== 0 && adjacent && <img aria-hidden="true" alt="" src={adjacent} draggable={false}
          className="image-lightbox-adjacent" style={{ left: `calc(${offset < 0 ? 150 : -50}% + ${offset}px)` }} />}
        {displaySrc && !failed ? <img key={slide} ref={imageRef} src={displaySrc} alt={alt} draggable={false}
          onError={() => setFailed(true)} data-glisse-backdrop=""
          style={{ translate: `${offset}px 0`, transition: offset ? undefined : 'translate 160ms ease-out', transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }} />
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
