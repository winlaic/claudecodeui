import { createContext, useContext } from 'react';

import type { LLMProvider, NotificationPreferencesState, SessionNotificationNotice, SubscribeServerEvents } from '@/shared/types';

type NotificationActions = { subscribe: SubscribeServerEvents; updatePreferences: (preferences: NotificationPreferencesState) => void;
  subscribeRemoval: (listener: (sequence: number) => void) => () => void;
  trackResults: (notices: SessionNotificationNotice[], replace?: boolean, nextCursor?: number) => void;
  readResults: (sessionId: string, provider: LLMProvider) => void;
  openNotice: (notice: SessionNotificationNotice) => void; autoExpand: boolean; preferencesReady: boolean };

/** This module's provider shares accepted preferences, live subscription and navigation with Settings and NotificationTray. */
export const SessionNotificationActionsContext = createContext<NotificationActions | null>(null);

/** Settings saves preferences and the notification tray uses shared navigation; standalone settings/tests may have no live workspace. */
export function useOptionalSessionNotificationActions() { return useContext(SessionNotificationActionsContext); }
