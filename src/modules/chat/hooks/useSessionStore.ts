import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { foldCodexDelta } from '@/protocol/codexStream';
import { ApiRequestError } from '@/shared/api';
/**
 * Session-keyed message store.
 *
 * Holds per-session state in a Map keyed by sessionId.
 * Session switch = change activeSessionId pointer. No clearing. Old data stays.
 * WebSocket handler = store.appendRealtime(msg.sessionId, msg). One line.
 * No localStorage for messages. Backend JSONL is the source of truth.
 */


import { readNormalizedMessageTime as readMessageTime, olderPagePrecedesCachedHistory, isOlderHistoryVersion, retainHistoryRevisionMessages } from '@/shared/utils';
import { requestSessionHistoryPage, applyHistoryInteractions, refreshLatestHistorySlot, rebuildHistoryCursor } from '@/modules/chat/utils/sessionHistoryReader';
import type { LLMProvider, NormalizedMessage, SessionSlot, LatestHistoryRefreshResult, CanRequestHistory } from '@/shared/types';
import { createOptimisticUserEchoReconciler, pruneRealtimeSupersededByServer } from '@/modules/chat/utils/sessionMessageReconciliation';
import {
  mergeOlderServerPage,
  SESSION_MESSAGES_PAGE_SIZE,
} from '@/modules/chat/utils/sessionMessagePagination';

const EMPTY: NormalizedMessage[] = [];

function createEmptySlot(): SessionSlot {
  return {
    serverMessages: EMPTY,
    realtimeMessages: EMPTY,
    merged: EMPTY,
    _lastServerRef: EMPTY,
    _lastRealtimeRef: EMPTY,
    _lastHasMore: false,
    status: 'idle',
    fetchedAt: 0,
    total: 0,
    totalKnown: true,
    hasMore: false,
    offset: 0,
    // `undefined` means "no page has reported usage for this session yet", and
    // every consumer distinguishes that from a reported `null`. Initialising it
    // to `null` made the two indistinguishable, so a provider whose history
    // payload carries no usage looked like one reporting zero — and every
    // history refresh overwrote the value fetched from the token-usage
    // endpoint with it.
    tokenUsage: undefined,
    _historyMutationQueue: Promise.resolve(),
    _reconcileUserEchoes: createOptimisticUserEchoReconciler(),
  };
}

function enqueueHistoryMutation<T>(
  slot: SessionSlot,
  operation: () => Promise<T>,
): Promise<T> {
  const result = slot._historyMutationQueue.then(operation);
  slot._historyMutationQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

/**
 * After `finalizeStreaming`, the client holds a synthetic assistant `text` row
 * while the sessions API soon returns the same reply with a different id.
 * Those sit back-to-back in merged order and look like duplicate bubbles until
 * A persisted-tail refresh reconciles realtime. Collapse same-text assistant rows and
 * stream_placeholder → text when content matches.
 */
function dedupeAdjacentAssistantEchoes(merged: NormalizedMessage[]): NormalizedMessage[] {
  const out: NormalizedMessage[] = [];
  for (const m of merged) {
    const prev = out[out.length - 1];
    if (prev) {
      if (prev.kind === 'stream_delta' && m.kind === 'text' && m.role === 'assistant') {
        const ps = (prev.content || '').trim();
        const ms = (m.content || '').trim();
        if (ps.length > 0 && ps === ms) {
          out[out.length - 1] = m;
          continue;
        }
      }
      if (
        prev.kind === 'text'
        && m.kind === 'text'
        && prev.role === 'assistant'
        && m.role === 'assistant'
      ) {
        const ms = (m.content || '').trim();
        if (ms.length > 0 && ms === (prev.content || '').trim()) {
          continue;
        }
      }
    }
    out.push(m);
  }
  return out;
}

/**
 * The time a row sorts by, which is its own except for one case.
 *
 * The optimistic echo of an edited message is the row whose clock cannot be
 * trusted against the rows around it. Providers that rewind by branching —
 * Codex has no way to resume a transcript partway, so an edit copies the kept
 * history into a new one — write the copy with the timestamps of the copy. So
 * every turn that survived the cut comes back from the next refresh stamped a
 * moment *after* the replacement was typed, and the message the user just sent
 * jumps to the top of the conversation.
 *
 * A replacement is by definition the newest thing in the conversation, so it
 * is sorted as such instead of by what the clock said when it was typed.
 */
function readSortTime(message: NormalizedMessage, replacementFloor: number): number {
  const time = readMessageTime(message) ?? 0;
  return message.replacesAnchorId ? Math.max(time, replacementFloor) : time;
}

function computeMerged(server: NormalizedMessage[], realtime: NormalizedMessage[], hasMore: boolean): NormalizedMessage[] {
  if (realtime.length === 0) {
    return dedupeAdjacentAssistantEchoes(server);
  }
  if (server.length === 0) {
    return dedupeAdjacentAssistantEchoes(realtime);
  }

  const serverIds = new Set(server.map((message) => message.id));
  const oldestLoadedTime = hasMore ? readMessageTime(server[0]) : null;
  const extra = realtime.filter((message) => {
    if (serverIds.has(message.id)) {
      return false;
    }
    // Confirmed rows belong to the loaded suffix. Keep uncertain local sends
    // visible, and retain older receipts in the slot until their page arrives.
    const messageTime = readMessageTime(message);
    if (
      !message.id.startsWith('local_')
      && oldestLoadedTime !== null
      && messageTime !== null
      && messageTime < oldestLoadedTime
    ) return false;
    return true;
  });

  if (extra.length === 0) {
    return dedupeAdjacentAssistantEchoes(server);
  }

  // Interleave by timestamp so live rows stay with their turn instead of
  // piling up at the bottom after every refresh. Sorting is stable and the
  // live rows come second, so a replacement that ties with the newest server
  // row still lands after it.
  const newestServerTime = server.reduce(
    (newest, message) => Math.max(newest, readMessageTime(message) ?? 0),
    0,
  );
  return dedupeAdjacentAssistantEchoes(
    [...server, ...extra].sort(
      (a, b) => readSortTime(a, newestServerTime) - readSortTime(b, newestServerTime),
    ),
  );
}

/**
 * Recompute slot.merged only when the input arrays have actually changed
 * (by reference). Returns true if merged was recomputed.
 */
function recomputeMergedIfNeeded(slot: SessionSlot): boolean {
  if (
    slot.serverMessages === slot._lastServerRef
    && slot.realtimeMessages === slot._lastRealtimeRef
    && slot.hasMore === slot._lastHasMore
  ) {
    return false;
  }
  // Reconcile ownership whenever either source changes, including older-page
  // loads and receipts that arrive before the history index catches up.
  slot.realtimeMessages = pruneRealtimeSupersededByServer(
    slot.serverMessages,
    slot._reconcileUserEchoes(slot.serverMessages, slot.realtimeMessages),
  );
  slot._lastServerRef = slot.serverMessages;
  slot._lastRealtimeRef = slot.realtimeMessages;
  slot._lastHasMore = slot.hasMore;
  slot.merged = computeMerged(slot.serverMessages, slot.realtimeMessages, slot.hasMore);
  return true;
}

async function refreshLatestSlotFromServer(sessionId: string, slot: SessionSlot, limit: number, canRequest?: CanRequestHistory): Promise<LatestHistoryRefreshResult> {
  const result = await refreshLatestHistorySlot(sessionId, slot, limit, canRequest);
  if (result.applied) recomputeMergedIfNeeded(slot);
  return result;
}

// ─── Stale threshold ─────────────────────────────────────────────────────────

const STALE_THRESHOLD_MS = 30_000;

const MAX_REALTIME_MESSAGES = 500;

// ─── Hook ────────────────────────────────────────────────────────────────────

export function useSessionStore() {
  const storeRef = useRef(new Map<string, SessionSlot>());
  const activeSessionIdRef = useRef<string | null>(null);
  // Bump to force re-render — only when the active session's data changes.
  // Session ids are stable for the whole conversation lifetime (the backend
  // allocates them before the first send), so slots are keyed directly with
  // no alias/redirect indirection.
  const [, setTick] = useState(0);
  const notify = useCallback((sessionId: string) => {
    if (sessionId === activeSessionIdRef.current) {
      setTick(n => n + 1);
    }
  }, []);

  const setActiveSession = useCallback((sessionId: string | null) => {
    activeSessionIdRef.current = sessionId;
  }, []);

  const getSlot = useCallback((sessionId: string): SessionSlot => {
    const store = storeRef.current;
    if (!store.has(sessionId)) {
      store.set(sessionId, createEmptySlot());
    }
    return store.get(sessionId)!;
  }, []);

  /**
   * Fetch messages from the provider sessions endpoint and populate serverMessages.
   *
   * Provider and project metadata are resolved server-side from `sessionId`.
   * The endpoint returns the standard `{ success, data }` envelope.
   */
  const fetchFromServer = useCallback(async (
    sessionId: string,
    opts: {
      limit?: number | null;
      offset?: number;
      canRequest?: CanRequestHistory;
    } = {},
  ) => {
    const slot = getSlot(sessionId);
    slot.status = 'loading';
    notify(sessionId);

    return enqueueHistoryMutation(slot, async () => {
      const { canRequest = () => true, ...requestOptions } = opts;
      if (!canRequest()) {
        slot.status = 'idle';
        notify(sessionId);
        return null;
      }

      try {
        let data = await requestSessionHistoryPage(sessionId, requestOptions);
        if (isOlderHistoryVersion(slot, data) && !slot.fetchedAt && canRequest()) data = await requestSessionHistoryPage(sessionId, requestOptions);
        if (isOlderHistoryVersion(slot, data)) {
          if (!slot.fetchedAt) throw new ApiRequestError('History changed while loading. Retry this conversation.', { status: 409, code: 'HISTORY_CURSOR_STALE' });
          slot.status = 'idle';
          slot.error = undefined;
          notify(sessionId);
          return slot;
        }
        slot.serverMessages = data.messages;
        slot.total = data.total;
        slot.hasMore = data.hasMore;
        slot.cursor = data.cursor;
        slot.historyVersion = data.historyVersion;
        slot.realtimeMessages = retainHistoryRevisionMessages(slot.realtimeMessages, data.historyVersion);
        slot.totalKnown = data.totalKnown;
        slot.offset = (requestOptions.offset ?? 0) + data.messages.length;
        slot.fetchedAt = Date.now();
        slot.status = 'idle';
        slot.error = undefined;
        applyHistoryInteractions(sessionId, data);
        recomputeMergedIfNeeded(slot);
        if (data.tokenUsage !== undefined) {
          slot.tokenUsage = data.tokenUsage;
        }

        notify(sessionId);
        return slot;
      } catch (error) {
        console.error(`[SessionStore] fetch failed for ${sessionId}:`, error);
        slot.status = 'error';
        slot.error = error instanceof Error ? error.message : String(error);
        notify(sessionId);
        return slot;
      }
    });
  }, [getSlot, notify]);

  /**
   * Load older (paginated) messages and prepend to serverMessages.
   */
  const fetchMore = useCallback(async (
    sessionId: string,
    opts: {
      limit?: number;
      canRequest?: CanRequestHistory;
    } = {},
  ) => {
    const slot = getSlot(sessionId);
    return enqueueHistoryMutation(slot, async () => {
      let prependedCount = 0;
      let changed = false;
      const canRequest = opts.canRequest ?? (() => true);
      if (!slot.hasMore || !canRequest()) return { slot, prependedCount };

      try {
        // A tail-relative offset can shift while JSONL is still growing. One
        // bounded latest-page reconciliation realigns the cache, after which
        // the older-page request is retried once with the new raw-row offset.
        for (let attempt = 0; attempt < 2 && slot.hasMore; attempt++) {
          if (!canRequest()) break;

          const cachedMessages = slot.serverMessages;
          const expectedTotal = slot.total;
          const data = await requestSessionHistoryPage(sessionId, {
            limit: opts.limit ?? SESSION_MESSAGES_PAGE_SIZE,
            offset: slot.offset,
            ...(slot.cursor ? { cursor: slot.cursor } : {}),
          });
          const olderMerge = mergeOlderServerPage(cachedMessages, data.messages);
          if (isOlderHistoryVersion(slot, data)) break;
          const shiftedWhileFetching = (
            (slot.cursor === undefined && data.total !== expectedTotal)
            || (data.historyVersion !== undefined && data.historyVersion !== slot.historyVersion)
            || olderMerge.overlapLength > 0
            || !olderPagePrecedesCachedHistory(data.messages, cachedMessages)
          );

          if (shiftedWhileFetching) {
            if (attempt > 0 || !canRequest()) break;
            const latestResult = await refreshLatestSlotFromServer(
              sessionId,
              slot,
              SESSION_MESSAGES_PAGE_SIZE,
              canRequest,
            );
            changed = changed || latestResult.changed;
            if (!latestResult.applied) break;
            continue;
          }

          slot.serverMessages = olderMerge.messages;
          slot.hasMore = data.hasMore;
          slot.cursor = data.cursor;
          slot.historyVersion = data.historyVersion;
          slot.totalKnown = data.totalKnown;
          slot.total = data.cursor !== undefined ? slot.serverMessages.length : data.total;
          slot.offset = slot.serverMessages.length;
          applyHistoryInteractions(sessionId, data);
          prependedCount = olderMerge.prependedCount;
          if (data.tokenUsage !== undefined) {
            slot.tokenUsage = data.tokenUsage;
          }
          recomputeMergedIfNeeded(slot);
          changed = true;
          break;
        }

        if (changed) notify(sessionId);
        return { slot, prependedCount };
      } catch (error) {
        if (error instanceof ApiRequestError && error.code === 'HISTORY_CURSOR_STALE') {
          const previousCount = slot.serverMessages.length;
          try {
            if (await rebuildHistoryCursor(sessionId, slot, canRequest)) {
              prependedCount = Math.max(0, slot.serverMessages.length - previousCount);
              recomputeMergedIfNeeded(slot); notify(sessionId);
              return { slot, prependedCount };
            }
          } catch (recoveryError) { console.error('[SessionStore] Cursor recovery failed', recoveryError); }
        }
        console.error(`[SessionStore] fetchMore failed for ${sessionId}:`, error);
        if (changed) notify(sessionId);
        return { slot, prependedCount };
      }
    });
  }, [getSlot, notify]);

  /**
   * Append a realtime (WebSocket) message to the correct session slot.
   * This works regardless of which session is actively viewed.
   */
  /**
   * Drops the message carrying `anchorId` and everything after it.
   *
   * Sent when an already-sent message is edited: the replacement streams in
   * from the provider, so the rows it supersedes have to go first or the
   * transcript shows the question twice. Runs on every subscribed client, not
   * just the one that made the edit.
   */
  const truncateAt = useCallback((sessionId: string, anchorId: string, historyVersion?: number) => {
    const slot = storeRef.current.get(sessionId);
    if (!slot) return;
    if (historyVersion !== undefined && historyVersion <= (slot.historyVersion ?? -1)) return;
    if (historyVersion !== undefined) { slot.historyVersion = historyVersion; slot.cursor = undefined; slot.totalKnown = false; slot.fetchedAt = 0; }

    const cutIndex = slot.serverMessages.findIndex(
      (message) => message.transcriptAnchorId === anchorId,
    );
    if (cutIndex < 0 && historyVersion === undefined) return;

    slot.serverMessages = cutIndex < 0 ? EMPTY : slot.serverMessages.slice(0, cutIndex);
    // Anything already streamed belonged to the turn being replaced — except
    // the replacement itself. The client that made the edit appends its
    // optimistic echo before the server acknowledges, so clearing live rows
    // outright took the message the user had just sent with it, and it only
    // came back when the run finished and the transcript was re-read.
    // Only the last one: a send that was refused leaves its echo behind, so a
    // second attempt at the same message would otherwise survive the cut
    // alongside the abandoned first and show the user both.
    const replacements = slot.realtimeMessages.filter(
      (message) => message.replacesAnchorId === anchorId,
    );
    slot.realtimeMessages = replacements.length > 0
      // Stamped here because this is the only place that knows how much of the
      // conversation survived, which is what tells the echo apart from the
      // turns it now sits after.
      ? [{ ...replacements[replacements.length - 1], replacesAfterRowCount: cutIndex }]
      : EMPTY;
    // `total` counts what the server would serve; it is about to be re-fetched
    // anyway, but leaving it high makes the pager offer pages that do not exist.
    slot.total = slot.serverMessages.length;
    slot.offset = slot.serverMessages.length;
    recomputeMergedIfNeeded(slot);
    notify(sessionId);
  }, [notify]);

  // Store fragments immediately, but reconcile and render at most once per
  // frame interval per session. A final snapshot always bypasses the timer.
  const pendingRenders = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const timers = pendingRenders.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const appendRealtime = useCallback((sessionId: string, msg: NormalizedMessage) => {
    // Reconciliation expects string IDs on every row, including on later history refreshes.
    // Reject a malformed frame before it can invalidate the entire session's cached tail.
    if (typeof msg.id !== 'string' || !msg.id.trim()) return;
    const slot = getSlot(sessionId);
    if (typeof msg.historyVersion === 'number' && msg.historyVersion < (slot.historyVersion ?? 0)) return;
    const normalizedMessage =
      msg.sessionId === sessionId
        ? msg
        : { ...msg, sessionId };
    // Providers may send successive snapshots of one native item. Preserve
    // its position while replacing its content, rather than duplicating a
    // user receipt, streaming text or tool progress in the transcript.
    // A native user receipt replaces a confirmed local echo by client identity,
    // without waiting for the persisted-tail refresh or comparing text.
    const realtime = normalizedMessage.kind === 'text' && normalizedMessage.role === 'user'
      ? slot.realtimeMessages.filter(message => {
          if (!message.id.startsWith('local_') || message.kind !== 'text' || message.role !== 'user') return true;
          const clientId = message.id.slice('local_'.length);
          return normalizedMessage.id !== clientId && !normalizedMessage.id.startsWith(`${clientId}_`);
        }) : slot.realtimeMessages;
    const index = realtime.findIndex(message => message.id === normalizedMessage.id
      && (!normalizedMessage.nativeItemId || (message.threadId === normalizedMessage.threadId && message.turnId === normalizedMessage.turnId)));
    const previous = realtime[index];
    // Older servers could replay a main-thread item through a child observer.
    // Keep the direct copy and never append the same text delta a second time.
    if (previous && !previous.parentToolUseId && normalizedMessage.parentToolUseId
      && normalizedMessage.nativeItemId && previous.nativeItemId === normalizedMessage.nativeItemId) return;
    if (msg.itemDelta && previous?.seq !== undefined && msg.seq !== undefined && previous.seq >= msg.seq) return;
    const next = foldCodexDelta(previous, normalizedMessage);
    let updated = [...realtime];
    if (index < 0) updated.push(next);
    else updated[index] = next;
    if (updated.length > MAX_REALTIME_MESSAGES) {
      updated = updated.slice(-MAX_REALTIME_MESSAGES);
    }
    slot.realtimeMessages = updated;
    if (msg.itemDelta) {
      if (!pendingRenders.current.has(sessionId)) {
        pendingRenders.current.set(sessionId, setTimeout(() => {
          pendingRenders.current.delete(sessionId);
          if (recomputeMergedIfNeeded(slot)) notify(sessionId);
        }, 60));
      }
      return;
    }
    recomputeMergedIfNeeded(slot);
    notify(sessionId);
  }, [getSlot, notify]);

  /**
   * Refreshes only the persisted tail and stitches it onto the contiguous
   * cached suffix. Large turns request a small offset bridge rather than the
   * whole transcript, and the final state is applied atomically.
   */
  const refreshLatestFromServer = useCallback(async (
    sessionId: string,
    opts: {
      limit?: number;
      canRequest?: CanRequestHistory;
    } = {},
  ) => {
    const slot = getSlot(sessionId);

    return enqueueHistoryMutation(slot, async () => {
      try {
        const result = await refreshLatestSlotFromServer(
          sessionId,
          slot,
          opts.limit ?? SESSION_MESSAGES_PAGE_SIZE,
          opts.canRequest,
        );
        if (result.changed) notify(sessionId);
        return { slot, ...result };
      } catch (error) {
        console.error(`[SessionStore] latest refresh failed for ${sessionId}:`, error);
        return { slot, applied: false, changed: false, deferred: false };
      }
    });
  }, [getSlot, notify]);

  /**
   * Check if a session's data is stale (>30s old).
   */
  const isStale = useCallback((sessionId: string) => {
    const slot = storeRef.current.get(sessionId);
    if (!slot) return true;
    return Date.now() - slot.fetchedAt > STALE_THRESHOLD_MS;
  }, []);

  /**
   * Update or create a streaming message (accumulated text so far).
   * Uses a well-known ID so subsequent calls replace the same message.
   */
  const updateStreaming = useCallback((sessionId: string, accumulatedText: string, msgProvider: LLMProvider) => {
    const slot = getSlot(sessionId);
    const streamId = `__streaming_${sessionId}`;
    const idx = slot.realtimeMessages.findIndex(m => m.id === streamId);
    const previous = slot.realtimeMessages[idx];
    const msg: NormalizedMessage = {
      id: streamId,
      renderId: previous?.renderId ?? `stream_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      sessionId,
      timestamp: new Date().toISOString(),
      provider: msgProvider,
      kind: 'stream_delta',
      content: accumulatedText,
    };
    if (idx >= 0) {
      slot.realtimeMessages = [...slot.realtimeMessages];
      slot.realtimeMessages[idx] = msg;
    } else {
      slot.realtimeMessages = [...slot.realtimeMessages, msg];
    }
    recomputeMergedIfNeeded(slot);
    notify(sessionId);
  }, [getSlot, notify]);

  /**
   * A completed reply gets a distinct protocol ID so the next turn can use the
   * streaming slot; renderId survives that transition to preserve its mounted content.
   */
  const finalizeStreaming = useCallback((sessionId: string) => {
    const slot = storeRef.current.get(sessionId);
    if (!slot) return;
    const streamId = `__streaming_${sessionId}`;
    const idx = slot.realtimeMessages.findIndex(m => m.id === streamId);
    if (idx >= 0) {
      const stream = slot.realtimeMessages[idx];
      slot.realtimeMessages = [...slot.realtimeMessages];
      slot.realtimeMessages[idx] = {
        ...stream,
        id: `text_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        kind: 'text',
        role: 'assistant',
      };
      recomputeMergedIfNeeded(slot);
      notify(sessionId);
    }
  }, [notify]);

  /**
   * Get merged messages for a session (for rendering).
   */
  const getMessages = useCallback((sessionId: string): NormalizedMessage[] => {
    return storeRef.current.get(sessionId)?.merged ?? EMPTY;
  }, []);

  /**
   * Get session slot (for status, pagination info, etc.).
   */
  const getSessionSlot = useCallback((sessionId: string): SessionSlot | undefined => {
    return storeRef.current.get(sessionId);
  }, []);

  return useMemo(() => ({
    fetchFromServer,
    fetchMore,
    appendRealtime,
    truncateAt,
    refreshLatestFromServer,
    setActiveSession,
    isStale,
    updateStreaming,
    finalizeStreaming,
    getMessages,
    getSessionSlot,
  }), [
    fetchFromServer, fetchMore, appendRealtime, truncateAt, refreshLatestFromServer,
    setActiveSession, isStale, updateStreaming, finalizeStreaming,
    getMessages, getSessionSlot,
  ]);
}

/** Full store API returned by useSessionStore; chat hooks take it as a parameter. */
export type SessionStore = ReturnType<typeof useSessionStore>;
