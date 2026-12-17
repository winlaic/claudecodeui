import { createContext, useContext } from 'react';

import type { NotificationPreferencesState } from '@/shared/types';

type NotificationActions = { updatePreferences: (preferences: NotificationPreferencesState) => void };

/** Used by this module's provider to share accepted preference updates with settings drafts. */
export const SessionNotificationActionsContext = createContext<NotificationActions | null>(null);

/** Settings publishes successfully saved preferences; standalone settings/tests may have no live workspace. */
export function useOptionalSessionNotificationActions() { return useContext(SessionNotificationActionsContext); }
