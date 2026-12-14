import { LoaderCircle } from 'lucide-react';
import { useCallback, useSyncExternalStore } from 'react';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';

/** ChatMessagesPane shows feedback only after the reader runs out of buffered history; this component never writes scroll position. */
export default function HistoryLoadingStatus({ containerRef, isLoading }: {
  containerRef: RefObject<HTMLDivElement | null>;
  isLoading: boolean;
}) {
  const { t } = useTranslation('chat');
  const subscribe = useCallback((onChange: () => void) => {
    const container = containerRef.current;
    if (!isLoading || !container) return () => {};
    container.addEventListener('scroll', onChange, { passive: true });
    return () => container.removeEventListener('scroll', onChange);
  }, [containerRef, isLoading]);
  // Subscribe to the actual scroll boundary, including moving away during a pending request.
  const isWaitingAtStart = useSyncExternalStore(subscribe,
    useCallback(() => isLoading && containerRef.current !== null && containerRef.current.scrollTop <= 1, [containerRef, isLoading]),
    () => false);

  if (!isWaitingAtStart) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      // Leave the sticky transcript actions accessible above this non-interactive notice.
      className="pointer-events-none absolute inset-x-0 top-[calc(var(--scroll-overlay-top-height,0px)+3.5rem)] z-20 flex justify-center px-4 motion-safe:animate-dialog-overlay-show sm:top-[calc(var(--scroll-overlay-top-height,0px)+4rem)]"
    >
      <div className="flex max-w-full items-center gap-2.5 rounded-full border border-border/60 bg-background/85 px-4 py-2.5 text-xs font-medium text-foreground shadow-lg shadow-black/5 backdrop-blur-md dark:shadow-black/20">
        <LoaderCircle aria-hidden="true" className="h-3.5 w-3.5 shrink-0 animate-spin text-primary motion-reduce:animate-none" />
        <span className="min-w-0">{t('session.loading.olderMessages')}</span>
      </div>
    </div>
  );
}
