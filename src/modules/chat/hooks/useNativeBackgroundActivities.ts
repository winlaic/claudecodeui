import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import type { NativeSessionActivity } from '@/shared/types';

/** BackgroundActivityMenu polls native tasks even while closed so its badge does not depend on loaded history. */
export function useNativeBackgroundActivities(sessionId: string | null, enabled: boolean, expanded: boolean, onChanged: () => Promise<void>) {
  const { t } = useTranslation('chat');
  // Native results are tagged with their session so another conversation's list is never shown during navigation.
  const [snapshot, setSnapshot] = useState<{ sessionId: string; activities: NativeSessionActivity[] } | null>(null);
  // Read/stop failures belong to this popover and preserve the last confirmed task state.
  const [failure, setFailure] = useState<{ sessionId: string; message: string } | null>(null);
  // A stop stays disabled until the engine confirms its outcome; other tasks keep their recorded state.
  const [stopping, setStopping] = useState<{ sessionId: string; id: string } | null>(null);
  const request = useRef<AbortController | null>(null);
  const activeSession = useRef(sessionId);
  const stopPending = useRef(false);
  useLayoutEffect(() => { activeSession.current = sessionId; }, [sessionId]);

  const refresh = useCallback(async (force = false) => {
    if (!sessionId || !enabled) return;
    if (request.current && !force) return;
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    try {
      const { data } = await readApiJson<{ data: NativeSessionActivity[] }>(await api.sessionActivities.read(sessionId, { signal: controller.signal }));
      if (!controller.signal.aborted && activeSession.current === sessionId) { setSnapshot({ sessionId, activities: data }); setFailure(null); }
    } catch (error) {
      if (!controller.signal.aborted && activeSession.current === sessionId) setFailure({ sessionId, message: error instanceof Error ? error.message : String(error) });
    } finally { if (request.current === controller) request.current = null; }
  }, [enabled, sessionId]);

  useEffect(() => {
    if (!enabled || !sessionId) return;
    let stopped = false;
    queueMicrotask(() => { if (!stopped) void refresh(true); });
    const timer = setInterval(() => void refresh(), expanded ? 5_000 : 15_000);
    return () => { stopped = true; clearInterval(timer); request.current?.abort(); };
  }, [enabled, expanded, refresh, sessionId]);

  const stop = useCallback(async (activity: NativeSessionActivity) => {
    if (!sessionId || !enabled || stopPending.current || activity.status !== 'running') return;
    stopPending.current = true; setStopping({ sessionId, id: activity.id }); setFailure(null);
    try {
      const { data } = await readApiJson<{ data: { stopped: boolean } }>(await api.sessionActivities.stop(sessionId, activity.id));
      if (!data.stopped) throw new Error(t('nativeActivity.notStopped'));
      if (activeSession.current === sessionId) { await refresh(true); await onChanged(); }
    } catch (error) {
      if (activeSession.current === sessionId) setFailure({ sessionId, message: error instanceof Error ? error.message : String(error) });
    } finally { stopPending.current = false; setStopping(null); }
  }, [enabled, onChanged, refresh, sessionId, t]);

  return {
    activities: enabled && snapshot?.sessionId === sessionId ? snapshot.activities : [],
    error: failure?.sessionId === sessionId ? failure.message : undefined,
    stoppingId: stopping?.sessionId === sessionId ? stopping.id : null,
    refresh, stop,
  };
}
