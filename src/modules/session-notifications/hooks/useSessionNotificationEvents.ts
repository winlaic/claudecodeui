import { useEffect, useLayoutEffect, useRef } from 'react';

import type { ServerEvent, SessionNotificationNotice, SubscribeServerEvents } from '@/shared/types';

/** Consumes only the orchestrator's fresh canonical notices; replayed transcript/control frames never generate notifications. */
export function useSessionNotificationEvents(subscribe: SubscribeServerEvents, onNotice: (notice: SessionNotificationNotice) => void, shouldNotify: (event: SessionNotificationNotice['event']) => boolean | Promise<boolean>) {
  // Socket callbacks read current saved preferences without resubscribing on every render.
  const latest = useRef({ onNotice, shouldNotify });
  useLayoutEffect(() => { latest.current = { onNotice, shouldNotify }; }, [onNotice, shouldNotify]);
  // Every delivery route uses the server occurrence ID; different runs remain different.
  const seen = useRef(new Set<string>());
  useEffect(() => {
    let active = true;
    const receive = (event: ServerEvent) => {
      if (event.kind !== 'session_notification') return;
      const notice = event.notice as SessionNotificationNotice | undefined;
      if (!notice || typeof notice.id !== 'string' || typeof notice.sessionId !== 'string' || seen.current.has(notice.id)) return;
      seen.current.add(notice.id);
      if (seen.current.size > 512) seen.current.delete(seen.current.values().next().value!);
      void (async () => {
        if (await latest.current.shouldNotify(notice.event) && active) latest.current.onNotice(notice);
      })();
    };
    const stop = subscribe(receive);
    return () => { active = false; stop(); };
  }, [subscribe]);
}
