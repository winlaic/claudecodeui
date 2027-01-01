import { api, readApiJson } from '@/shared/api';
import type { NormalizedMessage, SessionMessagesRequestOptions, SessionHistoryPage, SessionSlot, LatestHistoryRefreshResult, CanRequestHistory } from '@/shared/types';
import { olderPagePrecedesCachedHistory, isOlderHistoryVersion, retainHistoryRevisionMessages } from '@/shared/utils';
import { sideQuestionStore } from '@/modules/chat/hooks/useSideQuestions';
import { codexInteractionsStore } from '@/modules/chat/hooks/useCodexInteractions';
import { hasReachedCachedTailTimeBoundary, mergeLatestServerPage, mergeOlderServerPage, planLatestPageBridge, resolveLatestPagePagination, SESSION_MESSAGES_PAGE_SIZE } from '@/modules/chat/utils/sessionMessagePagination';

const SESSION_HISTORY_REQUEST_TIMEOUT_MS = 30_000;

/** Used by the chat session store to coordinate persisted history reads. */
export async function requestSessionHistoryPage(
  sessionId: string,
  options: SessionMessagesRequestOptions,
  signal?: AbortSignal,
): Promise<SessionHistoryPage> {
  const response = await api.providers.sessionMessages(sessionId, options, {
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(SESSION_HISTORY_REQUEST_TIMEOUT_MS)]) : AbortSignal.timeout(SESSION_HISTORY_REQUEST_TIMEOUT_MS),
  });
  type HistoryPayload = Partial<SessionHistoryPage> & {
    sideQuestions?: SessionHistoryPage['interactions']['sideQuestions'];
    asyncQuestions?: SessionHistoryPage['interactions']['asyncQuestions'];
    questionThreadId?: string;
  };
  const body = await readApiJson<HistoryPayload & { data?: HistoryPayload }>(response);
  const data = body.data ?? body;
  const messages: NormalizedMessage[] = Array.isArray(data.messages) ? data.messages : [];

  // The server sends the session's whole side-question list on every page
  // (not just the page's own rows), so the store is replaced here rather
  // than merged, regardless of which page this request fetched.
  return {
    messages,
    total: typeof data.total === 'number' ? data.total : messages.length,
    hasMore: Boolean(data.hasMore),
    cursor: typeof data.cursor === 'string' || data.cursor === null ? data.cursor : undefined,
    historyVersion: typeof data.historyVersion === 'number' ? data.historyVersion : undefined,
    totalKnown: data.totalKnown !== false,
    interactions: {
      sideQuestions: Array.isArray(data.sideQuestions) ? data.sideQuestions : undefined,
      asyncQuestions: Array.isArray(data.asyncQuestions) ? data.asyncQuestions : undefined,
      threadId: typeof data.questionThreadId === 'string' ? data.questionThreadId : undefined,
    },
    ...(
      data && typeof data === 'object' && 'tokenUsage' in data
        ? { tokenUsage: data.tokenUsage }
        : {}
    ),
  };
}

/** Used by the chat session store to coordinate persisted history reads. */
export function applyHistoryInteractions(sessionId: string, page: SessionHistoryPage): void {
  if (page.interactions.sideQuestions) sideQuestionStore.replaceForSession(sessionId, page.interactions.sideQuestions);
  if (page.historyVersion !== undefined) codexInteractionsStore.setHistoryVersion(sessionId, page.historyVersion);
  if (page.interactions.asyncQuestions) codexInteractionsStore.replaceQuestions(sessionId, page.interactions.asyncQuestions, page.interactions.threadId);
}

/** Used by the chat session store to coordinate persisted history reads. */
// Token usage is JSON response data, so compare its serialized value instead
// of treating each freshly parsed response object as a state change.
function hasEquivalentTokenUsage(left: unknown, right: unknown): boolean {
  return Object.is(left, right) || JSON.stringify(left) === JSON.stringify(right);
}

/** Used by the chat session store to coordinate persisted history reads. */
/**
 * Fetches and atomically applies a bounded persisted-tail reconciliation.
 * Every request is finite. Claude/Codex bridge discovery may use more than one
 * bounded chunk because their response `total` omits paginated tool results.
 */
export async function refreshLatestHistorySlot(
  sessionId: string,
  slot: SessionSlot,
  limit: number,
  canRequest: CanRequestHistory = () => true,
): Promise<LatestHistoryRefreshResult> {
  if (!canRequest()) {
    return { applied: false, changed: false, deferred: true };
  }

  const previousServerMessages = slot.serverMessages;
  const previousTotal = slot.total;
  const previousHasMore = slot.hasMore;
  const latestPage = await requestSessionHistoryPage(sessionId, {
    limit,
    offset: 0,
  });
  if (isOlderHistoryVersion(slot, latestPage)) return { applied: false, changed: false, deferred: false };
  const isCursorPage = latestPage.cursor !== undefined;
  const changedVersion = latestPage.historyVersion !== undefined && latestPage.historyVersion !== slot.historyVersion;
  let nextCursor = slot.cursor;

  let nextServerMessages: NormalizedMessage[] | null = null;
  let nextHasMore = previousHasMore;

  // A page with no older rows is the complete authoritative transcript. This
  // also removes cached rows after a provider-side truncation.
  if (!latestPage.hasMore || changedVersion) {
    nextServerMessages = latestPage.messages;
    nextHasMore = latestPage.hasMore;
    nextCursor = latestPage.cursor;
  } else if (previousServerMessages.length === 0) {
    nextServerMessages = latestPage.messages;
    nextHasMore = true;
    nextCursor = latestPage.cursor;
  } else {
    let fetchedWindow = latestPage.messages;
    let oldestFetchedPage = latestPage;
    let bridgeRowsFetched = 0;
    let reachedStartOfHistory = false;
    let mergedPage = mergeLatestServerPage(previousServerMessages, fetchedWindow);

    while (
      mergedPage.overlapLength === 0
      && (isCursorPage || !hasReachedCachedTailTimeBoundary(previousServerMessages, fetchedWindow))
    ) {
      const bridgeRequest = isCursorPage
        ? oldestFetchedPage.cursor ? { limit: SESSION_MESSAGES_PAGE_SIZE, cursor: oldestFetchedPage.cursor } : null
        : planLatestPageBridge(
        previousServerMessages,
        latestPage.messages,
        previousTotal,
        latestPage.total,
        bridgeRowsFetched,
      );
      if (!bridgeRequest) break;
      if (!canRequest()) {
        return { applied: false, changed: false, deferred: true };
      }

      const bridgePage = await requestSessionHistoryPage(sessionId, bridgeRequest);
      if ((!isCursorPage && bridgePage.total !== latestPage.total) || bridgePage.historyVersion !== latestPage.historyVersion) {
        console.warn(`[SessionStore] History changed while bridging ${sessionId}; retaining cached suffix.`);
        return { applied: false, changed: false, deferred: false };
      }
      if (bridgePage.messages.length === 0) break;

      const bridgeMerge = mergeOlderServerPage(fetchedWindow, bridgePage.messages);
      if (
        bridgeMerge.overlapLength > 0
        || !olderPagePrecedesCachedHistory(bridgePage.messages, fetchedWindow)
      ) {
        console.warn(`[SessionStore] History shifted while bridging ${sessionId}; retaining cached suffix.`);
        return { applied: false, changed: false, deferred: false };
      }

      fetchedWindow = bridgeMerge.messages;
      oldestFetchedPage = bridgePage;
      bridgeRowsFetched += bridgePage.messages.length;
      mergedPage = mergeLatestServerPage(previousServerMessages, fetchedWindow);

      if (!bridgePage.hasMore) {
        reachedStartOfHistory = true;
        break;
      }
    }

    if (reachedStartOfHistory) {
      nextServerMessages = fetchedWindow;
      nextHasMore = false;
      nextCursor = null;
    } else if (mergedPage.overlapLength > 0) {
      nextServerMessages = mergedPage.messages;
      nextHasMore = resolveLatestPagePagination(
        previousServerMessages.length,
        nextServerMessages.length,
        previousHasMore,
        oldestFetchedPage.hasMore,
      ).hasMore;
    }
  }

  let changed = false;
  if (
    latestPage.tokenUsage !== undefined
    && !hasEquivalentTokenUsage(latestPage.tokenUsage, slot.tokenUsage)
  ) {
    slot.tokenUsage = latestPage.tokenUsage;
    changed = true;
  }

  if (!nextServerMessages) {
    console.warn(`[SessionStore] Could not bridge latest history for ${sessionId}; retaining cached suffix.`);
    return { applied: false, changed, deferred: false };
  }

  slot.serverMessages = nextServerMessages;
  slot.total = isCursorPage ? nextServerMessages.length : latestPage.total;
  slot.totalKnown = isCursorPage ? !nextHasMore : latestPage.totalKnown;
  slot.cursor = nextCursor;
  slot.historyVersion = latestPage.historyVersion;
  slot.realtimeMessages = retainHistoryRevisionMessages(slot.realtimeMessages, latestPage.historyVersion);
  slot.offset = nextServerMessages.length;
  slot.hasMore = nextHasMore;
  slot.fetchedAt = Date.now();
  applyHistoryInteractions(sessionId, latestPage);

  return { applied: true, changed: true, deferred: false };
}

/** Session store rebuilds an expired read cursor with bounded pages; this never repeats a mutation. */
export async function rebuildHistoryCursor(sessionId: string, slot: SessionSlot, canRequest: CanRequestHistory): Promise<boolean> {
  const desired = Math.max(slot.serverMessages.length + SESSION_MESSAGES_PAGE_SIZE, SESSION_MESSAGES_PAGE_SIZE);
  let page = await requestSessionHistoryPage(sessionId, { limit: SESSION_MESSAGES_PAGE_SIZE });
  let rows = page.messages;
  const version = page.historyVersion;
  while (rows.length < desired && page.hasMore && page.cursor) {
    if (!canRequest()) return false;
    const next = await requestSessionHistoryPage(sessionId, { limit: SESSION_MESSAGES_PAGE_SIZE, cursor: page.cursor });
    if (next.historyVersion !== version || !next.messages.length) return false;
    rows = [...next.messages, ...rows]; page = next;
  }
  if (!canRequest() || isOlderHistoryVersion(slot, page)) return false;
  slot.serverMessages = rows;
  slot.cursor = page.cursor;
  slot.historyVersion = version;
  slot.realtimeMessages = retainHistoryRevisionMessages(slot.realtimeMessages, version);
  slot.hasMore = page.hasMore;
  slot.totalKnown = page.totalKnown;
  slot.total = rows.length;
  slot.offset = rows.length;
  slot.fetchedAt = Date.now();
  applyHistoryInteractions(sessionId, page);
  return true;
}
