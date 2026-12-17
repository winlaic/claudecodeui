import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, CircleAlert, MessageCircleQuestion, Square, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { SessionNotificationNotice } from '@/shared/types';
import '@/modules/session-notifications/sessionNotifications.css';

function NotificationCard({ notice, onDismiss, onOpen }: {
  notice: SessionNotificationNotice; onDismiss: (id: string) => void; onOpen: (notice: SessionNotificationNotice) => void;
}) {
  const { t } = useTranslation('settings');
  // Keeps the card mounted during its exit animation, including the automatic ten-second dismissal.
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setClosing(true), 10_000);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!closing) return;
    // Matches the exit duration; also removes the card when reduced motion disables animation.
    const timer = window.setTimeout(() => onDismiss(notice.id), 240);
    return () => window.clearTimeout(timer);
  }, [closing, notice.id, onDismiss]);
  const label = t(`notifications.sessionCards.${notice.event}`);
  const Icon = notice.event === 'question' ? MessageCircleQuestion : notice.event === 'failed' ? CircleAlert : notice.event === 'stopped' ? Square : Check;
  return (
    <div role="listitem" className={`session-notification-card${closing ? ' is-closing' : ''}`}>
      <button type="button" className="session-notification-open" onClick={() => { onOpen(notice); setClosing(true); }}
        aria-label={`${notice.projectName} · ${notice.sessionName} · ${label}`}>
        <span className={`session-notification-icon ${notice.event}`}><Icon size={18} strokeWidth={2} /></span>
        <span className="session-notification-text">
          <span className="session-notification-project" title={notice.projectName}>{notice.projectName}</span>
          <span className="session-notification-session" title={notice.sessionName}>{notice.sessionName}</span>
          <span className={`session-notification-event ${notice.event}`}>{label}</span>
        </span>
      </button>
      <button type="button" className="session-notification-close" aria-label={t('notifications.sessionCards.close')}
        onClick={() => setClosing(true)}><X size={14} /></button>
    </div>
  );
}

/** Used by this module's provider to present independent, dismissible notices above workspace overlays. */
export function SessionNotificationCards({ notices, onDismiss, onOpen }: {
  notices: SessionNotificationNotice[]; onDismiss: (id: string) => void; onOpen: (notice: SessionNotificationNotice) => void;
}) {
  const { t } = useTranslation('settings');
  if (!notices.length) return null;
  return createPortal(
    <div className="session-notifications" role="list" aria-label={t('notifications.sessionCards.title')} aria-live="polite">
      {notices.map(notice => <NotificationCard key={notice.id} notice={notice} onDismiss={onDismiss} onOpen={onOpen} />)}
    </div>, document.body,
  );
}
