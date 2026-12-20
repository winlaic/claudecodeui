import { useContext, useLayoutEffect, useRef } from 'react';

import { QueuedMessageMotionContext } from '@/modules/chat/context/QueuedMessageMotionContext';

/** Queue cards register their actual receipt identity and leave a short visual snapshot when consumed. */
export function useQueuedMessageSource(id: string | undefined) {
  const motion = useContext(QueuedMessageMotionContext);
  // The source host is measured without storing layout in React state.
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (id && ref.current) return motion?.source(id, ref.current);
  }, [id, motion]);
  return ref;
}

/** MessageComponent animates only bubbles paired with a queue card from this viewed session. */
export function useQueuedMessageTarget(id: string | undefined) {
  const motion = useContext(QueuedMessageMotionContext);
  // The real bubble stays in transcript layout while its visual copy travels.
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (id && ref.current) motion?.target(id, ref.current.querySelector<HTMLElement>('.transcript-user-bubble') ?? ref.current);
  }, [id, motion]);
  return ref;
}
