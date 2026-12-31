import { act, renderHook } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import { useChatRealtimeHandlers } from '@/modules/chat/hooks/useChatRealtimeHandlers';
import { useSessionStore } from '@/modules/chat/hooks/useSessionStore';
import type { ServerEvent } from '@/shared/types';

test('global session notices never enter transcript history or block later user echoes', () => {
  let receive: ((event: ServerEvent) => void) | undefined;
  const subscribe = (listener: (event: ServerEvent) => void) => { receive = listener; return () => { receive = undefined; }; };
  const idle = vi.fn();
  const { result } = renderHook(() => {
    const store = useSessionStore();
    useChatRealtimeHandlers({
      isActive: true, subscribe, provider: 'codex', selectedSession: { id: 'session' }, currentSessionId: 'session',
      setTokenBudget: vi.fn(), pendingPermissionRequests: [], setPendingPermissionRequests: vi.fn(),
      streamTimerRef: { current: null }, accumulatedStreamRef: { current: '' }, lastSeqRef: { current: new Map() },
      statusCheckSentAtRef: { current: new Map() }, onSessionIdle: idle,
      requestLatestMessages: async () => {}, sessionStore: store,
    });
    return store;
  });
  for (const kind of ['session_completed', 'session_questioned', 'session_notification', 'notification_history_changed']) {
    act(() => receive?.({ kind, sessionId: 'session', notificationId: 'notice' }));
  }
  act(() => receive?.({ kind: 'unknown_control', id: 'also-not-a-row', sessionId: 'session' }));
  let failure: unknown;
  try {
    act(() => receive?.({ kind: 'text', id: 'native-user', role: 'user', content: 'Already delivered', sessionId: 'session', provider: 'codex', timestamp: new Date().toISOString() }));
  } catch (error) { failure = error; }
  expect(failure).toBeUndefined();
  expect(result.current.getMessages('session').map(row => row.id)).toEqual(['native-user']);
  expect(idle).not.toHaveBeenCalled();
});
