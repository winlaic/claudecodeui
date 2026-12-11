import { useCallback, useLayoutEffect, useRef } from 'react';

/** Chat session state uses view ownership to keep pagination and deferred scrolling within the conversation that requested them. */
export function useTranscriptViewScope(projectId: string | null, sessionId: string | null, isActive: boolean) {
  // Each visit has a distinct identity, including returning to the same session.
  const view = useRef({});
  // Hidden transcripts retain their data but must not receive delayed scroll writes.
  const active = useRef(isActive);
  // Discard deferred writes as soon as their view leaves the screen.
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const clearTimers = useCallback(() => {
    for (const timer of timers.current) clearTimeout(timer);
    timers.current.clear();
  }, []);

  useLayoutEffect(() => {
    view.current = {};
    return () => { view.current = {}; clearTimers(); };
  }, [clearTimers, projectId, sessionId]);
  useLayoutEffect(() => {
    active.current = isActive;
    if (!isActive) clearTimers();
  }, [clearTimers, isActive]);

  const capture = useCallback(() => {
    const owner = view.current;
    return () => view.current === owner;
  }, []);
  const defer = useCallback((callback: () => void, delay: number) => {
    const isCurrent = capture();
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      if (isCurrent() && active.current) callback();
    }, delay);
    timers.current.add(timer);
  }, [capture]);

  return { capture, defer };
}
