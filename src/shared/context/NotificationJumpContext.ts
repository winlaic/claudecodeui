import { createContext } from 'react';

// Workspace notification clicks wait for the destination chat to own its scroll container.
export const NotificationJumpContext = createContext<{ sessionId: string; consume: () => void } | null>(null);
