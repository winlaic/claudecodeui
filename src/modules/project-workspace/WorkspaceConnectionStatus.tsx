import { WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useWebSocket } from '@/shared/context/WebSocketContext';

/**
 * Rendered by WorkspaceHeader so that a lost chat connection is visible on
 * every tab: while the socket is down nothing typed into the chat can reach the
 * server. Shows nothing while connected or during the first handshake.
 */
export default function WorkspaceConnectionStatus() {
  const { t } = useTranslation();
  const { connectionStatus } = useWebSocket();
  const isDisconnected = connectionStatus === 'disconnected';
  // Names the chat connection, since the Shell tab shows its own socket's state.
  const description = t('status.chatConnectionLost');

  return (
    <>
      {/* Always mounted so screen readers announce the text when it appears (a
          region inserted together with its text is not reliably announced).
          Visually hidden and absolutely positioned, so while connected it takes
          no room and no flex gap from the title. */}
      <div role="status" aria-live="polite" className="sr-only">
        {isDisconnected ? description : null}
      </div>
      {isDisconnected && (
        // The live region announces this icon-only warning to screen readers.
        <span
          aria-hidden="true"
          title={description}
          className="inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-amber-500/10 text-amber-800 dark:text-amber-300"
        >
          <WifiOff className="h-3.5 w-3.5 flex-shrink-0" />
        </span>
      )}
    </>
  );
}
