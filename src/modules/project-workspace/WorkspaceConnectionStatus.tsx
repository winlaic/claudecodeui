import { WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useWebSocket } from '@/shared/context/WebSocketContext';
import { Toast } from '@/shared/ui/Toast';

/** ProjectWorkspaceRoute keeps one persistent reconnect notice across views, projects and device sizes. */
export default function WorkspaceConnectionStatus() {
  const { t } = useTranslation();
  const { connectionStatus } = useWebSocket();
  return <Toast toast={connectionStatus === 'disconnected' ? { type: 'info', message: t('status.chatConnectionLost') } : null}
    icon={<WifiOff aria-hidden="true" />} />;
}
