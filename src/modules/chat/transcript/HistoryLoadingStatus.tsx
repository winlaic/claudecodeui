import { useCallback, useSyncExternalStore } from 'react';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';

import { Toast } from '@/shared/ui/Toast';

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

  return <Toast toast={{ type: 'loading', message: t('session.loading.olderMessages') }} />;
}
