import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { api, readApiJson } from '@/shared/api';
import type { NativeSubagentHistoryAnchor, NativeSubagentHistoryPage, SubagentActivity } from '@/shared/types';

/** Task panels load native child output only while expanded and merge stable rows with the live timeline. */
export function useNativeSubagentHistory(sessionId: string | null, anchor: NativeSubagentHistoryAnchor | undefined, open: boolean, live: SubagentActivity[] = []) {
  const anchorIdentity = anchor ? JSON.stringify(anchor) : '';
  const scope = JSON.stringify([sessionId, anchorIdentity]);
  // Keep pages, loading and failures within the same application session and verified spawn.
  const [view, setView] = useState<{ scope: string; data: NativeSubagentHistoryPage | null; busy: boolean; error: string | null } | null>(null);
  const generation = useRef(0);
  useLayoutEffect(() => { generation.current++; }, [scope, open]);
  useEffect(() => {
    if (!sessionId || !anchorIdentity || !open) return;
    let stopped = false; const requestGeneration = generation.current;
    void api.sessionActivities.history(sessionId, JSON.parse(anchorIdentity)).then(readApiJson<{ data: NativeSubagentHistoryPage }>).then(({ data }) => {
      if (!stopped && generation.current === requestGeneration) setView({ scope, data, busy: false, error: null });
    }).catch((error) => {
      if (!stopped && generation.current === requestGeneration) setView({ scope, data: null, busy: false, error: error instanceof Error ? error.message : String(error) });
    });
    return () => { stopped = true; };
  }, [sessionId, anchorIdentity, scope, open]);
  const current = view?.scope === scope ? view : null;
  const data = current?.data;
  const activity = useMemo(() => {
    const rows = [...(data?.activity ?? [])]; const indexes = new Map(rows.map((row, index) => [row.id ?? row.toolId, index]));
    for (const row of live) {
      const id = row.id ?? row.toolId; const previous = id ? indexes.get(id) : undefined;
      if (previous === undefined) { if (id) indexes.set(id, rows.length); rows.push(row); }
      else rows[previous] = row;
    }
    return rows;
  }, [data, live]);
  const loadMore = useCallback(async () => {
    if (!sessionId || !data?.cursor || !anchorIdentity) return;
    const requestGeneration = generation.current;
    setView({ scope, data, busy: true, error: null });
    try {
      const { data: page } = await readApiJson<{ data: NativeSubagentHistoryPage }>(await api.sessionActivities.history(sessionId, { ...JSON.parse(anchorIdentity), cursor: data.cursor, historyVersion: data.historyVersion }));
      if (generation.current === requestGeneration) setView({ scope, data: { ...page, activity: [...page.activity, ...data.activity] }, busy: false, error: null });
    } catch (error) {
      if (generation.current === requestGeneration) setView({ scope, data, busy: false, error: error instanceof Error ? error.message : String(error) });
    }
  }, [sessionId, anchorIdentity, scope, data]);
  return { activity, status: data?.status, hasMore: Boolean(data?.cursor), busy: current?.busy ?? false, error: current?.error ?? null, loadMore };
}
