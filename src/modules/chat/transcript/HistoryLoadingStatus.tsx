import { LoaderCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** ChatMessagesPane overlays paging feedback without changing message geometry or intercepting gestures. */
export default function HistoryLoadingStatus() {
  const { t } = useTranslation('chat');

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
