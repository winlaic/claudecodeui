import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NormalizedMessage, Project, ProjectSession } from '@/shared/types';

/**
 * Session state owns pagination/search request scoping. Geometry and conditional
 * following are covered by transcriptScrollController and browser regressions.
 */

vi.mock('@/shared/api', () => ({
  api: {
    providers: {
      sessionTokenUsage: () => Promise.resolve({ ok: false, json: async () => ({}) }),
    },
  },
}));

const SESSION_A = 'session-a';
const SESSION_B = 'session-b';

const project: Project = {
  projectId: 'project-1',
  path: '/repo',
  fullPath: '/repo',
  displayName: 'Repo',
  isStarred: false,
};

const buildMessage = (index: number, timestamp: string): NormalizedMessage => ({
  id: `m-${index}`,
  kind: 'text',
  role: index % 2 === 0 ? 'user' : 'assistant',
  provider: 'claude',
  sessionId: SESSION_A,
  content: `message ${index}`,
  timestamp,
} as NormalizedMessage);

/**
 * jsdom has no layout, so scrollHeight/clientHeight are always 0 and assigning
 * scrollTop emits nothing. These are the exact reads the scroll code makes.
 */
function createContainer(scrollHeight: number, clientHeight: number) {
  const element = document.createElement('div');
  const writes: number[] = [];
  let scrollTop = Math.max(0, scrollHeight - clientHeight);

  Object.defineProperty(element, 'scrollHeight', { get: () => scrollHeight });
  Object.defineProperty(element, 'clientHeight', { get: () => clientHeight });
  Object.defineProperty(element, 'clientWidth', { value: 768 });
  Object.defineProperty(element, 'scrollTop', {
    get: () => scrollTop,
    set: (next: number) => {
      // Clamp physical offsets as browsers do; retain requested writes for the deferred-scroll assertions.
      scrollTop = Math.max(0, Math.min(next, scrollHeight - clientHeight));
      writes.push(next);
    },
  });

  const row = document.createElement('div');
  row.dataset.messageIds = '["fixture-row"]';
  row.getBoundingClientRect = () => ({ top: -scrollTop, bottom: scrollHeight - scrollTop, height: scrollHeight } as DOMRect);
  element.getBoundingClientRect = () => ({ top: 0, bottom: clientHeight, height: clientHeight } as DOMRect);
  element.appendChild(row);

  return { element: element as HTMLDivElement, writes, scrollHeight, setHeight: (height: number) => { scrollHeight = height; } };
}

function createStore(messagesBySession: Map<string, NormalizedMessage[]>) {
  // A hydrated slot, so the session-loading effect takes its early return
  // instead of re-fetching on every render.
  const slotFor = (sessionId: string) => ({
    fetchedAt: 1,
    status: 'idle' as const,
    total: messagesBySession.get(sessionId)?.length ?? 0,
    hasMore: false,
    offset: messagesBySession.get(sessionId)?.length ?? 0,
  });

  return {
    fetchFromServer: vi.fn(async (sessionId: string) => slotFor(sessionId)),
    fetchMore: vi.fn(async (sessionId: string) => ({ slot: slotFor(sessionId), prependedCount: 0 })),
    appendRealtime: vi.fn(),
    refreshLatestFromServer: vi.fn(async (sessionId: string) => ({
      slot: slotFor(sessionId),
      applied: true,
      changed: false,
      deferred: false,
    })),
    setActiveSession: vi.fn(),
    isStale: vi.fn(() => false),
    updateStreaming: vi.fn(),
    finalizeStreaming: vi.fn(),
    getMessages: vi.fn((sessionId: string) => messagesBySession.get(sessionId) ?? []),
    getSessionSlot: vi.fn((sessionId: string) => slotFor(sessionId)),
  };
}

async function renderChatSessionState(options: {
  session: ProjectSession;
  store: ReturnType<typeof createStore>;
}) {
  const { useChatSessionState } = await import('@/modules/chat/hooks/useChatSessionState');

  return renderHook(
    ({ session }: { session: ProjectSession }) =>
      useChatSessionState({
        isActive: true,
        selectedProject: project,
        selectedSession: session,
        ws: null,
        sendMessage: vi.fn(),
        resetStreamingState: vi.fn(),
        statusCheckSentAtRef: { current: new Map() },
        lastSeqRef: { current: new Map() },
        sessionStore: options.store as never,
      }),
    { initialProps: { session: options.session } },
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  // Search/reveal frames are advanced explicitly; the transcript controller has no timer-based scrolling.
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetModules();
});

describe('search jump ownership', () => {
  it('does not follow the user into the next session', { timeout: 20_000 }, async () => {
    const messages = new Map<string, NormalizedMessage[]>([
      [SESSION_A, [buildMessage(0, '2026-01-01T00:00:00.000Z')]],
      [SESSION_B, [buildMessage(1, '2026-01-01T00:00:05.000Z')]],
    ]);
    const store = createStore(messages);
    const searchSession = {
      id: SESSION_A,
      __searchTargetSnippet: 'message 0',
      __searchTargetTimestamp: '2026-01-01T00:00:00.000Z',
    } as unknown as ProjectSession;

    const { result, rerender } = await renderChatSessionState({ session: searchSession, store });

    const container = createContainer(5000, 500);
    // The row session B renders. The jump requested against session A resolves
    // by timestamp, and on its last retry it accepts the nearest row it can
    // find — which, after the switch, is this one.
    const sessionBRow = document.createElement('div');
    sessionBRow.setAttribute('data-message-timestamp', '2026-01-01T00:00:05.000Z');
    container.element.appendChild(sessionBRow);

    act(() => {
    const previousTop = container.element.scrollTop;
    (result.current.scrollContainerRef as { current: HTMLDivElement | null }).current = container.element;
    result.current.scrollController.connect(container.element, 'project-1:session-a', true, !result.current.isLoadingSessionMessages);
    result.current.scrollController.afterCommit(null);
    container.element.scrollTop = previousTop;
  });
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;

    // Let the jump arm and start retrying.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    // The user gives up waiting and opens a different session.
    await act(async () => {
      rerender({ session: { id: SESSION_B } as ProjectSession });
    });

    // Let the whole retry budget elapse (20 retries, 150ms apart).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3400);
    });

    assert.equal(
      scrollIntoView.mock.calls.length,
      0,
      'a jump requested in the previous session must not scroll the new one',
    );
    assert.equal(
      container.element.querySelectorAll('.search-highlight-flash').length,
      0,
      'and must not flash the search highlight on one of its rows',
    );
  });
});

it('a late older-page response cannot restore the previous conversation on the first scroll', async () => {
  const messages = new Map<string, NormalizedMessage[]>([
    [SESSION_A, [buildMessage(0, '2026-01-01T00:00:00.000Z')]],
    [SESSION_B, [buildMessage(1, '2026-01-01T00:00:05.000Z')]],
  ]);
  const store = createStore(messages);
  store.getSessionSlot.mockImplementation(id => ({ fetchedAt: 1, status: 'idle', total: 100, hasMore: id === SESSION_A, offset: 1 }));
  let finish!: (value: Awaited<ReturnType<typeof store.fetchMore>>) => void;
  store.fetchMore.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const { result, rerender } = await renderChatSessionState({ session: { id: SESSION_A } as ProjectSession, store });
  await act(async () => {});
  const container = createContainer(5000, 500);
  act(() => {
    const previousTop = container.element.scrollTop;
    (result.current.scrollContainerRef as { current: HTMLDivElement | null }).current = container.element;
    result.current.scrollController.connect(container.element, 'project-1:session-a', true, !result.current.isLoadingSessionMessages);
    result.current.scrollController.afterCommit(null);
    container.element.scrollTop = previousTop;
  });
  container.element.scrollTop = 0;
  let older!: Promise<void>;
  act(() => { older = result.current.handleScroll(); });
  expect(store.fetchMore).toHaveBeenCalledOnce();
  await act(async () => { rerender({ session: { id: SESSION_B } as ProjectSession }); });
  container.element.scrollTop = 4500;
  await act(async () => { finish({ slot: { fetchedAt: 1, status: 'idle', total: 100, hasMore: false, offset: 21 }, prependedCount: 20 }); await older; });
  container.writes.length = 0;
  // The first scroll changes user intent and runs the layout effect. A stale
  // restoration must not be left waiting to override this conversation.
  await act(async () => { container.element.scrollTop = 4400; await result.current.handleScroll(); });
  expect(container.writes).toEqual([4400]);
});

it('a native scroll at the tail of a short first page does not load older history', async () => {
  const messages = new Map<string, NormalizedMessage[]>([[SESSION_A, [buildMessage(0, '2026-01-01T00:00:00.000Z')]]]);
  const store = createStore(messages);
  store.getSessionSlot.mockReturnValue({ fetchedAt: 1, status: 'idle', total: 100, hasMore: true, offset: 1 });
  const { result } = await renderChatSessionState({ session: { id: SESSION_A } as ProjectSession, store });
  await act(async () => {});
  const container = createContainer(548, 500);
  act(() => {
    const previousTop = container.element.scrollTop;
    (result.current.scrollContainerRef as { current: HTMLDivElement | null }).current = container.element;
    result.current.scrollController.connect(container.element, 'project-1:session-a', true, !result.current.isLoadingSessionMessages);
    result.current.scrollController.afterCommit(null);
    container.element.scrollTop = previousTop;
  });
  await act(async () => { await result.current.handleScroll(); });
  expect(store.fetchMore).not.toHaveBeenCalled();
  await act(async () => { await result.current.handleUserScrollUp(); });
  expect(store.fetchMore).toHaveBeenCalledOnce();
});

it('refills history when a lazy-layout commit already recorded the upcoming native scroll', async () => {
  const messages = new Map<string, NormalizedMessage[]>([[SESSION_A, [buildMessage(0, '2026-01-01T00:00:00.000Z')]]]);
  const store = createStore(messages);
  store.getSessionSlot.mockReturnValue({ fetchedAt: 1, status: 'idle', total: 100, hasMore: true, offset: 1 });
  const { result } = await renderChatSessionState({ session: { id: SESSION_A } as ProjectSession, store });
  await act(async () => {});
  const container = createContainer(5000, 500);
  act(() => {
    (result.current.scrollContainerRef as { current: HTMLDivElement | null }).current = container.element;
    result.current.scrollController.connect(container.element, 'project-1:session-a', true, true);
    result.current.scrollController.afterCommit(null);
    container.element.scrollTop = 0;
    result.current.scrollController.afterCommit(null, 'project-1:session-a');
  });
  await act(async () => { await result.current.handleScroll(); });
  expect(store.fetchMore).toHaveBeenCalledOnce();
});

it('an unscrollable first page requests older history without claiming upward user intent', async () => {
  const messages = new Map<string, NormalizedMessage[]>([[SESSION_A, [buildMessage(0, '2026-01-01T00:00:00.000Z')]]]);
  const store = createStore(messages);
  store.getSessionSlot.mockReturnValue({ fetchedAt: 1, status: 'idle', total: 100, hasMore: true, offset: 1 });
  const { result, rerender } = await renderChatSessionState({ session: { id: SESSION_A } as ProjectSession, store });
  await act(async () => {});
  const container = createContainer(300, 500);
  await act(async () => {
    (result.current.scrollContainerRef as { current: HTMLDivElement | null }).current = container.element;
    result.current.scrollController.connect(container.element, 'project-1:session-a', true, true);
    result.current.scrollController.afterCommit(null);
    rerender({ session: { id: SESSION_A } as ProjectSession });
  });
  expect(store.fetchMore).toHaveBeenCalledOnce();
  expect(result.current.isUserScrolledUp).toBe(false);
});

it('layout scroll events during the first history request do not become user scroll intent', async () => {
  const messages = new Map<string, NormalizedMessage[]>([[SESSION_A, [buildMessage(0, '2026-01-01T00:00:00.000Z')]]]);
  const store = createStore(messages);
  store.getSessionSlot.mockReturnValue({ fetchedAt: 0, status: 'idle', total: 0, hasMore: false, offset: 0 });
  store.fetchFromServer.mockImplementation(() => new Promise(() => {}));
  const { result } = await renderChatSessionState({ session: { id: SESSION_A } as ProjectSession, store });
  const container = createContainer(5000, 500); container.element.scrollTop = 0;
  act(() => {
    const previousTop = container.element.scrollTop;
    (result.current.scrollContainerRef as { current: HTMLDivElement | null }).current = container.element;
    result.current.scrollController.connect(container.element, 'project-1:session-a', true, !result.current.isLoadingSessionMessages);
    result.current.scrollController.afterCommit(null);
    container.element.scrollTop = previousTop;
  });
  expect(result.current.isLoadingSessionMessages).toBe(true);
  await act(async () => { await result.current.handleScroll(); });
  expect(result.current.isUserScrolledUp).toBe(false);
});

it('a short history buffer keeps loading after one upward gesture until history is exhausted', async () => {
  const messages = new Map<string, NormalizedMessage[]>([[SESSION_A, [buildMessage(99, '2026-01-01T00:00:02.000Z')]]]);
  const store = createStore(messages);
  const slot = { fetchedAt: 1, status: 'idle' as const, total: 100, hasMore: true, offset: 1 };
  store.getSessionSlot.mockReturnValue(slot);
  store.fetchMore.mockImplementation(async () => {
    messages.set(SESSION_A, [buildMessage(messages.get(SESSION_A)!.length, '2026-01-01T00:00:00.000Z'), ...messages.get(SESSION_A)!]);
    const count = messages.get(SESSION_A)!.length;
    return { slot: { ...slot, hasMore: count < 3, offset: count }, prependedCount: 1 };
  });
  const { result, rerender } = await renderChatSessionState({ session: { id: SESSION_A } as ProjectSession, store });
  await act(async () => {});
  const container = createContainer(300, 500); container.element.scrollTop = 0;
  act(() => {
    const previousTop = container.element.scrollTop;
    (result.current.scrollContainerRef as { current: HTMLDivElement | null }).current = container.element;
    result.current.scrollController.connect(container.element, 'project-1:session-a', true, !result.current.isLoadingSessionMessages);
    result.current.scrollController.afterCommit(null);
    container.element.scrollTop = previousTop;
  });
  await act(async () => { await result.current.handleUserScrollUp(); rerender({ session: { id: SESSION_A } as ProjectSession }); });
  expect(store.fetchMore).toHaveBeenCalledTimes(2);
  // A short buffer needs no second gesture or synthetic scroll event; exhaustion stops further requests.
  expect(container.element.scrollTop).toBe(0);
  await act(async () => { await result.current.handleUserScrollUp(); });
  console.log(JSON.stringify({ atTop: container.element.scrollTop, olderPageRequests: store.fetchMore.mock.calls.length }));
  expect(store.fetchMore).toHaveBeenCalledTimes(2);
});

it('expands older cached messages before issuing another history request', async () => {
  const messages = new Map<string, NormalizedMessage[]>([[SESSION_A, Array.from({ length: 140 }, (_, index) =>
    buildMessage(index, new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString()))]]);
  const store = createStore(messages);
  const { result } = await renderChatSessionState({ session: { id: SESSION_A } as ProjectSession, store });
  await act(async () => {});
  expect(result.current.visibleMessageCount).toBe(100);
  const container = createContainer(4000, 500);
  act(() => {
    (result.current.scrollContainerRef as { current: HTMLDivElement | null }).current = container.element;
    result.current.scrollController.connect(container.element, 'project-1:session-a', true, true);
    result.current.scrollController.afterCommit(null);
    container.element.scrollTop = 100;
  });
  await act(async () => { await result.current.handleScroll(); });
  expect(result.current.visibleMessageCount).toBe(140);
  expect(store.fetchMore).not.toHaveBeenCalled();
});
