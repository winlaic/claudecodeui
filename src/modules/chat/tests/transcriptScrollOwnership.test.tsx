import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NormalizedMessage, Project, ProjectSession } from '@/shared/types';

/**
 * The transcript's scroll position is written from five places coordinated by
 * refs and timers rather than by one owner. These are the two cases where that
 * coordination was observably wrong; both are timing bugs, so they are driven
 * on fake timers rather than by clicking.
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
  Object.defineProperty(element, 'scrollTop', {
    get: () => scrollTop,
    set: (next: number) => {
      // Clamp physical offsets as browsers do; retain requested writes for the deferred-scroll assertions.
      scrollTop = Math.max(0, Math.min(next, scrollHeight - clientHeight));
      writes.push(next);
    },
  });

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
  // The initial-scroll effect is a separate writer that re-scrolls to the
  // bottom every animation frame until the height settles. It would satisfy an
  // assertion meant for the deferred timer, so it is silenced here — these
  // tests are about which writer wins, and it is not one of the two.
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetModules();
});

describe('deferred scroll-to-bottom', () => {
  it('does not yank the view back down when the user scrolls up inside the delay', async () => {
    const messages = new Map<string, NormalizedMessage[]>([
      [SESSION_A, [buildMessage(0, '2026-01-01T00:00:00.000Z')]],
    ]);
    const store = createStore(messages);
    const { result, rerender } = await renderChatSessionState({
      session: { id: SESSION_A } as ProjectSession,
      store,
    });

    const container = createContainer(5000, 500);
    (result.current.scrollContainerRef as { current: HTMLDivElement | null }).current = container.element;

    // A new row lands while the user is at the bottom: a scroll is armed for +50ms.
    messages.set(SESSION_A, [
      ...messages.get(SESSION_A)!,
      buildMessage(1, '2026-01-01T00:00:01.000Z'),
    ]);
    act(() => {
      rerender({ session: { id: SESSION_A } as ProjectSession });
    });

    // ...and the user drags upward before it fires.
    act(() => {
      result.current.setIsUserScrolledUp(true);
    });
    container.writes.length = 0;

    act(() => {
      vi.advanceTimersByTime(200);
    });

    assert.deepEqual(
      container.writes,
      [],
      `a scroll armed before the user scrolled up must not fire afterwards; got ${JSON.stringify(container.writes)}`,
    );
  });

  it('still sticks to the bottom when the user has not scrolled away', async () => {
    const messages = new Map<string, NormalizedMessage[]>([
      [SESSION_A, [buildMessage(0, '2026-01-01T00:00:00.000Z')]],
    ]);
    const store = createStore(messages);
    const { result, rerender } = await renderChatSessionState({
      session: { id: SESSION_A } as ProjectSession,
      store,
    });

    const container = createContainer(5000, 500);
    (result.current.scrollContainerRef as { current: HTMLDivElement | null }).current = container.element;

    messages.set(SESSION_A, [
      ...messages.get(SESSION_A)!,
      buildMessage(1, '2026-01-01T00:00:01.000Z'),
    ]);
    act(() => {
      rerender({ session: { id: SESSION_A } as ProjectSession });
    });
    container.writes.length = 0;

    act(() => {
      vi.advanceTimersByTime(200);
    });

    expect(container.writes).toContain(container.scrollHeight);
  });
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

    (result.current.scrollContainerRef as { current: HTMLDivElement | null }).current = container.element;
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
  store.fetchFromServer.mockImplementation(async (id) => ({ fetchedAt: 1, status: 'idle', total: 100, hasMore: id === SESSION_A, offset: 1 }));
  let finish!: (value: Awaited<ReturnType<typeof store.fetchMore>>) => void;
  store.fetchMore.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const { result, rerender } = await renderChatSessionState({ session: { id: SESSION_A } as ProjectSession, store });
  await act(async () => {});
  const container = createContainer(5000, 500);
  (result.current.scrollContainerRef as { current: HTMLDivElement | null }).current = container.element;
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
  store.fetchFromServer.mockImplementation(async () => ({ fetchedAt: 1, status: 'idle', total: 100, hasMore: true, offset: 1 }));
  const { result } = await renderChatSessionState({ session: { id: SESSION_A } as ProjectSession, store });
  await act(async () => {});
  const container = createContainer(548, 500);
  (result.current.scrollContainerRef as { current: HTMLDivElement | null }).current = container.element;
  await act(async () => { await result.current.handleScroll(); });
  expect(store.fetchMore).not.toHaveBeenCalled();
  await act(async () => { await result.current.handleUserScrollUp(); });
  expect(store.fetchMore).toHaveBeenCalledOnce();
});

it('layout scroll events during the first history request do not become user scroll intent', async () => {
  const messages = new Map<string, NormalizedMessage[]>([[SESSION_A, [buildMessage(0, '2026-01-01T00:00:00.000Z')]]]);
  const store = createStore(messages);
  store.fetchFromServer.mockImplementation(() => new Promise(() => {}));
  const { result } = await renderChatSessionState({ session: { id: SESSION_A } as ProjectSession, store });
  const container = createContainer(5000, 500); container.element.scrollTop = 0;
  (result.current.scrollContainerRef as { current: HTMLDivElement | null }).current = container.element;
  expect(result.current.isLoadingSessionMessages).toBe(true);
  await act(async () => { await result.current.handleScroll(); });
  expect(result.current.isUserScrolledUp).toBe(false);
});

it('an older-page response preserves scrolling done after the request began', async () => {
  const messages = new Map<string, NormalizedMessage[]>([[SESSION_A, [buildMessage(1, '2026-01-01T00:00:01.000Z')]]]);
  const store = createStore(messages);
  store.fetchFromServer.mockImplementation(async () => ({ fetchedAt: 1, status: 'idle', total: 100, hasMore: true, offset: 1 }));
  let finish!: (value: Awaited<ReturnType<typeof store.fetchMore>>) => void;
  store.fetchMore.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const { result, rerender } = await renderChatSessionState({ session: { id: SESSION_A } as ProjectSession, store });
  await act(async () => {});
  const container = createContainer(5000, 500);
  (result.current.scrollContainerRef as { current: HTMLDivElement | null }).current = container.element;
  container.element.scrollTop = 0;
  let older!: Promise<void>;
  act(() => { older = result.current.handleScroll(); });
  expect(store.fetchMore).toHaveBeenCalledOnce();
  await act(async () => { container.element.scrollTop = 600; await result.current.handleScroll(); });
  container.setHeight(7000);
  messages.set(SESSION_A, [buildMessage(0, '2026-01-01T00:00:00.000Z'), ...messages.get(SESSION_A)!]);
  await act(async () => {
    finish({ slot: { fetchedAt: 1, status: 'idle', total: 100, hasMore: false, offset: 2 }, prependedCount: 1 });
    await older;
    rerender({ session: { id: SESSION_A } as ProjectSession });
  });
  console.log(JSON.stringify({ scrolledWhileLoading: 600, addedHeight: 2000, restoredTop: container.element.scrollTop }));
  expect(container.element.scrollTop).toBe(2600);
});

it('loading the full transcript also preserves scrolling done while waiting', async () => {
  const messages = new Map<string, NormalizedMessage[]>([[SESSION_A, [buildMessage(1, '2026-01-01T00:00:01.000Z')]]]);
  const store = createStore(messages);
  const slot = { fetchedAt: 1, status: 'idle' as const, total: 100, hasMore: true, offset: 1 };
  store.fetchFromServer.mockResolvedValue(slot);
  const { result, rerender } = await renderChatSessionState({ session: { id: SESSION_A } as ProjectSession, store });
  await act(async () => {});
  let finish!: (value: typeof slot) => void;
  store.fetchFromServer.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const container = createContainer(5000, 500);
  (result.current.scrollContainerRef as { current: HTMLDivElement | null }).current = container.element;
  container.element.scrollTop = 0;
  let loading!: Promise<void>;
  act(() => { loading = result.current.loadAllMessages(); });
  await act(async () => { container.element.scrollTop = 600; await result.current.handleScroll(); });
  container.setHeight(7000);
  messages.set(SESSION_A, [buildMessage(0, '2026-01-01T00:00:00.000Z'), ...messages.get(SESSION_A)!]);
  await act(async () => {
    finish({ ...slot, hasMore: false, offset: 2 });
    await loading;
    rerender({ session: { id: SESSION_A } as ProjectSession });
  });
  expect(container.element.scrollTop).toBe(2600);
});

it('another upward gesture loads the next short page without having to scroll down first', async () => {
  const messages = new Map<string, NormalizedMessage[]>([[SESSION_A, [buildMessage(99, '2026-01-01T00:00:02.000Z')]]]);
  const store = createStore(messages);
  const slot = { fetchedAt: 1, status: 'idle' as const, total: 100, hasMore: true, offset: 1 };
  store.fetchFromServer.mockResolvedValue(slot);
  store.fetchMore.mockImplementation(async () => {
    messages.set(SESSION_A, [buildMessage(messages.get(SESSION_A)!.length, '2026-01-01T00:00:00.000Z'), ...messages.get(SESSION_A)!]);
    return { slot: { ...slot, offset: messages.get(SESSION_A)!.length }, prependedCount: 1 };
  });
  const { result, rerender } = await renderChatSessionState({ session: { id: SESSION_A } as ProjectSession, store });
  await act(async () => {});
  const container = createContainer(300, 500); container.element.scrollTop = 0;
  (result.current.scrollContainerRef as { current: HTMLDivElement | null }).current = container.element;
  await act(async () => { await result.current.handleUserScrollUp(); rerender({ session: { id: SESSION_A } as ProjectSession }); });
  expect(store.fetchMore).toHaveBeenCalledOnce();
  // A short page remains at zero and emits no native scroll event between the two gestures.
  expect(container.element.scrollTop).toBe(0);
  await act(async () => { await result.current.handleUserScrollUp(); });
  console.log(JSON.stringify({ atTop: container.element.scrollTop, olderPageRequests: store.fetchMore.mock.calls.length }));
  expect(store.fetchMore).toHaveBeenCalledTimes(2);
});
