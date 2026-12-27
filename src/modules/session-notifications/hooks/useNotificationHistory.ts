import { useCallback, useEffect, useRef, useState } from 'react';

import { api } from '@/shared/api';
import type { SessionNotificationHistoryPage, SessionNotificationRecord, SubscribeServerEvents } from '@/shared/types';

/** The notification tray reads durable history; epochs and clear watermarks prevent stale requests from resurrecting deleted cards. */
export function useNotificationHistory(subscribe: SubscribeServerEvents) {
  // Keep rendered records, pagination and feedback together for atomic page commits.
  const [state, setState] = useState<{ items: SessionNotificationRecord[]; total: number; loading: boolean; hasMore: boolean; error: string | null }>({ items: [], total: 0, loading: true, hasMore: false, error: null });
  // Only server-confirmed clears/removals advance the epoch or hide records from older fetches.
  const control = useRef({ alive: true, epoch: 0, head: 0, cursor: undefined as number | undefined, more: false, clearedThrough: 0, removed: new Set<number>() });
  const load = useCallback(async (cursor?: number, replace = false) => {
    const current = control.current;
    const epoch = current.epoch;
    const head = cursor === undefined ? ++current.head : current.head;
    setState(value => ({ ...value, loading: true, error: null }));
    try {
      const response = await api.notifications.history(cursor);
      if (!response.ok) throw new Error('loadFailed');
      const { data } = await response.json() as { data: SessionNotificationHistoryPage };
      if (!current.alive || current.epoch !== epoch || current.head !== head) return;
      const records = data.notifications.filter(item => item.sequence > current.clearedThrough && !current.removed.has(item.sequence));
      setState(value => {
        const keep = replace ? [] : value.items;
        const merged = new Map([...keep, ...records].map(item => [item.id, item]));
        const items = [...merged.values()].sort((a, b) => b.sequence - a.sequence);
        if (replace || cursor !== undefined) current.cursor = data.nextCursor;
        return { items, total: data.total ?? items.length, loading: false, error: null, hasMore: current.cursor !== undefined };
      });
    } catch { if (current.alive && current.epoch === epoch && current.head === head) setState(value => ({ ...value, loading: false, error: 'loadFailed' })); }
  }, []);
  useEffect(() => {
    control.current.alive = true;
    void load(undefined, true);
    const stop = subscribe(event => {
      if (event.kind === 'notification_history_changed') { control.current.epoch++; void load(undefined, true); }
      else if (event.kind === 'session_notification') {
        const notice = event.notice as SessionNotificationRecord | undefined;
        if (notice?.id && notice.event !== 'question') setState(value => ({ ...value, items: value.items.filter(item => item.id === notice.id || item.sessionId !== notice.sessionId || item.provider !== notice.provider || item.event !== notice.event) }));
        void load();
      } else if (event.kind === 'websocket_reconnected') { control.current.epoch++; void load(undefined, true); }
    });
    return () => { control.current.alive = false; control.current.epoch++; stop(); };
  }, [load, subscribe]);
  const loadMore = useCallback(async () => {
    if (control.current.more || control.current.cursor === undefined) return;
    control.current.more = true;
    try { await load(control.current.cursor); } finally { control.current.more = false; }
  }, [load]);
  const clearAll = useCallback(async (): Promise<number | null> => {
    try {
      const response = await api.notifications.clear();
      if (!response.ok) throw new Error();
      const { data } = await response.json() as { data: { clearedThrough: number } };
      control.current.epoch++; control.current.clearedThrough = Math.max(control.current.clearedThrough, data.clearedThrough);
      setState(value => {
        const items = value.items.filter(item => item.sequence > data.clearedThrough);
        return { ...value, items, total: items.length, error: null };
      });
      await load(undefined, true);
      return data.clearedThrough;
    } catch { setState(value => ({ ...value, error: 'clearFailed' })); return null; }
  }, [load]);
  const remove = useCallback(async (item: SessionNotificationRecord): Promise<boolean> => {
    try {
      const response = await api.notifications.remove(item.sequence);
      if (!response.ok) throw new Error();
      control.current.epoch++; control.current.removed.add(item.sequence);
      setState(value => ({ ...value, items: value.items.filter(candidate => candidate.id !== item.id), total: Math.max(0, value.total - 1), error: null }));
      await load(); return true;
    } catch { setState(value => ({ ...value, error: 'clearFailed' })); return false; }
  }, [load]);
  return { ...state, loadMore, clearAll, remove, refresh: load };
}
