import { Check, CircleAlert, MessageCircleQuestion, Square, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { SessionNotificationNotice } from '@/shared/types';
import '@/modules/session-notifications/sessionNotifications.css';

/** The toast queue and notification center use exactly the same glass card, content and click target. Lifetime belongs to the toast wrapper. */
export function SessionNotificationCard({ notice, onOpen, onDismiss, transient = false, closing = false, onMouseEnter, onMouseLeave }: {
  notice: SessionNotificationNotice; onOpen: (notice: SessionNotificationNotice) => void; onDismiss: () => void;
  transient?: boolean; closing?: boolean; onMouseEnter?: () => void; onMouseLeave?: () => void;
}) {
  const { t } = useTranslation('settings');
  const label = t(`notifications.sessionCards.${notice.event}`);
  const Icon = notice.event === 'question' ? MessageCircleQuestion : notice.event === 'failed' ? CircleAlert : notice.event === 'stopped' ? Square : Check;
  return <div role="listitem" className={`session-notification-card${transient ? ' is-transient' : ''}${closing ? ' is-closing' : ''}`}
    onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>
    <button type="button" className="session-notification-open" onClick={() => onOpen(notice)} aria-label={`${notice.projectName} · ${notice.sessionName} · ${label}`}>
      <span className={`session-notification-icon ${notice.event}`}><Icon size={18} strokeWidth={2} /></span>
      <span className="session-notification-text">
        <span className="session-notification-project" title={notice.projectName}>{notice.projectName}</span>
        <span className="session-notification-session" title={notice.sessionName}>{notice.sessionName}</span>
        <span className={`session-notification-event ${notice.event}`}>{label}</span>
      </span>
    </button>
    <button type="button" className="session-notification-close" aria-label={t('notifications.sessionCards.close')} onClick={onDismiss}><X size={14} /></button>
  </div>;
}
