import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ComponentProps, ReactNode, RefObject } from 'react';
import { useTranslation } from 'react-i18next';

import { useChatImageLoader } from '@/modules/chat/hooks/useChatImageLoader';
import type { ChatImage, ChatMessage, TranscriptScrollController } from '@/shared/types';
import { ImageLightbox } from '@/shared/ui/ImageLightbox';

type Photo = Pick<ComponentProps<typeof ImageLightbox>, 'src' | 'alt' | 'loadVariant'>;
type Entry = {
  row: HTMLElement;
  button?: HTMLButtonElement;
  index?: number;
  photo?: Photo;
  image?: ChatImage;
  preview?: boolean;
};

// Scope authenticated thumbnail sources and the open action to a single chat pane.
const GalleryContext = createContext<{
  sources: WeakMap<HTMLButtonElement, Photo>;
  open: (button: HTMLButtonElement) => void;
} | null>(null);

/** Chat attachments, viewed images and Markdown share one trigger, including outside a transcript. */
export function TranscriptImageButton({ index, children, className, ...photo }: Photo & {
  index?: number;
  children: ReactNode;
  className: string;
}) {
  const { t } = useTranslation();
  const gallery = useContext(GalleryContext);
  // Standalone Markdown previews have no surrounding transcript to navigate.
  const [expanded, setExpanded] = useState(false);
  return <>
    <button type="button" data-transcript-image="" data-image-index={index}
      ref={button => { if (button) gallery?.sources.set(button, photo); }}
      onClick={event => gallery ? gallery.open(event.currentTarget) : setExpanded(true)}
      aria-label={t('chat:misc.expandImage', { name: photo.alt })} className={className}>
      {children}
    </button>
    {expanded && <ImageLightbox {...photo} onClose={() => setExpanded(false)} />}
  </>;
}

function locate(entry: Entry, navigateTo: TranscriptScrollController['navigateTo']) {
  const { row, index, button } = entry;
  if (!row.isConnected) return;
  const reveal = () => {
    const target = button?.isConnected ? button : index === undefined ? null : row.querySelector<HTMLButtonElement>(`button[data-image-index="${index}"]`);
    if (!target) return false;
    navigateTo(target);
    target.focus({ preventScroll: true });
    target.animate?.([{ outline: '3px solid #499aff', outlineOffset: '4px' },
      { outline: '3px solid transparent', outlineOffset: '4px' }], { duration: 1600, easing: 'ease-in' });
    return true;
  };
  if (reveal()) return;
  // Scroll the placeholder into the observer's range before looking for its thumbnail.
  navigateTo(row);
  if (index === undefined) return;
  const observer = new MutationObserver(() => { if (reveal()) observer.disconnect(); });
  observer.observe(row, { childList: true, subtree: true });
  window.setTimeout(() => observer.disconnect(), 5000);
}

/** ChatMessagesPane supplies the ordered history, including rows outside the lazy mount window. */
export function TranscriptImageGallery({ children, containerRef, projectId, viewKey, active, navigateTo, getImageRows, loadPage, loadingPage }: {
  children: ReactNode;
  containerRef: RefObject<HTMLDivElement | null>;
  projectId: string;
  viewKey: string;
  active: boolean;
  navigateTo: TranscriptScrollController['navigateTo'];
  getImageRows: () => Map<string, ChatMessage>;
  loadPage?: (container: HTMLDivElement) => Promise<boolean>;
  loadingPage: boolean;
}) {
  // A snapshot keeps the current occurrence stable when new messages arrive during viewing.
  const [gallery, setGallery] = useState<{ entries: Entry[]; position: number; viewKey: string; seeking?: boolean } | null>(null);
  const sources = useMemo(() => new WeakMap<HTMLButtonElement, Photo>(), []);
  const collect = useCallback((container: HTMLDivElement) => {
    const rows = getImageRows();
    const entries: Entry[] = [];
    for (const row of container.querySelectorAll<HTMLElement>('[data-scroll-key]')) {
      const message = rows.get(row.dataset.scrollKey!);
      const preview = message?.isTaskNotification;
      if (row.dataset.rowMounted === 'false') {
        message?.images?.forEach((image, index) => entries.push({ row, image, index, preview }));
        continue;
      }
      for (const element of row.querySelectorAll<HTMLElement>('[data-transcript-image], [data-image-index]')) {
        const index = element.dataset.imageIndex === undefined ? undefined : Number(element.dataset.imageIndex);
        const trigger = element instanceof HTMLButtonElement ? element : undefined;
        const photo = trigger && sources.get(trigger);
        if (photo) entries.push({ row, button: trigger, index, photo });
        else if (index !== undefined && message?.images?.[index]) entries.push({ row, index, image: message.images[index], preview });
      }
    }
    return entries;
  }, [getImageRows, sources]);
  const context = useMemo(() => ({
    sources,
    open(button: HTMLButtonElement) {
      const container = containerRef.current;
      if (!container) return;
      const entries = collect(container);
      const position = entries.findIndex(entry => entry.button === button);
      if (position >= 0) setGallery({ entries, position, viewKey });
    },
  }), [collect, containerRef, sources, viewKey]);

  if (gallery && (!active || gallery.viewKey !== viewKey)) setGallery(null);
  const current = active && gallery?.viewKey === viewKey ? gallery.entries[gallery.position] : undefined;
  const { alt, loadVariant } = useChatImageLoader(current?.image, projectId, current?.preview);
  // Only a request past the first photo paginates. Recheck after each history commit,
  // stopping at the first match, on cancellation, or when the server has no more pages.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !current || !gallery?.seeking || loadingPage) return;
    const stop = () => {
      // Loading changes the effect dependencies. Only the original request may end its own search.
      setGallery(previous => previous === gallery ? { ...gallery, seeking: false } : previous);
    };
    const frame = requestAnimationFrame(() => {
      const entries = collect(container);
      const at = entries.findIndex(entry => entry.row === current.row && (current.index === undefined
        ? entry.button === current.button : entry.index === current.index));
      if (at > 0) {
        setGallery({ entries, position: at - 1, viewKey });
      } else if (at === 0 && loadPage) {
        void loadPage(container).then(loaded => { if (!loaded) stop(); }, stop);
      } else stop();
    });
    return () => cancelAnimationFrame(frame);
  }, [collect, containerRef, current, gallery, loadPage, loadingPage, viewKey]);

  const previous = gallery?.entries[gallery.position - 1];
  const next = gallery?.entries[gallery.position + 1];
  return <GalleryContext.Provider value={context}>
    {children}
    {gallery && current && <ImageLightbox {...(current.photo ?? { src: current.image?.data, alt, loadVariant })}
      onClose={() => setGallery(null)}
      gallery={{
        index: gallery.position,
        count: gallery.entries.length,
        previousSrc: previous?.photo?.src ?? previous?.image?.data,
        nextSrc: next?.photo?.src ?? next?.image?.data,
        hasEarlier: Boolean(loadPage) || gallery.seeking,
        seeking: gallery.seeking,
        onChange: position => setGallery({ ...gallery, position: Math.max(0, position), seeking: position < 0 }),
        onLocate: () => {
          setGallery(null);
          requestAnimationFrame(() => locate(current, navigateTo));
        },
      }} />}
  </GalleryContext.Provider>;
}
