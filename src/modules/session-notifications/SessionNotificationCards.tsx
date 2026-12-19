import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import type { SessionNotificationNotice } from '@/shared/types';
import { SessionNotificationCard } from '@/modules/session-notifications/SessionNotificationCard';
import { useNotificationStackMotion } from '@/modules/session-notifications/hooks/useNotificationStackMotion';

function TransientCard({ notice, durationSeconds, onDismiss, onOpen }: {
  notice: SessionNotificationNotice; onDismiss: (id: string) => void; onOpen: (notice: SessionNotificationNotice) => void;
  durationSeconds: number;
}) {
  // Pause while the user reads the card; leaving restarts its configured lifetime.
  const [hovered, setHovered] = useState(false);
  // Keep the same card mounted through its short exit animation.
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    if (hovered || closing || durationSeconds === 0) return;
    const timer = window.setTimeout(() => setClosing(true), durationSeconds * 1_000);
    return () => window.clearTimeout(timer);
  }, [hovered, closing, durationSeconds]);
  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(() => onDismiss(notice.id), 240);
    return () => window.clearTimeout(timer);
  }, [closing, notice.id, onDismiss]);
  return <SessionNotificationCard notice={notice} transient closing={closing}
    onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)} onDismiss={() => setClosing(true)}
    onOpen={value => { onOpen(value); setClosing(true); }} />;
}

/** The workspace provider mounts transient notices in a portal, independently of the chat's layout and history. */
export function SessionNotificationCards({ notices, durationSeconds, onDismiss, onOpen }: {
  notices: SessionNotificationNotice[]; onDismiss: (id: string) => void; onOpen: (notice: SessionNotificationNotice) => void;
  durationSeconds: number;
}) {
  const { t } = useTranslation('settings');
  const stackRef = useNotificationStackMotion();
  if (!notices.length) return null;
  return createPortal(<div ref={stackRef} className="session-notifications" role="list" aria-label={t('notifications.sessionCards.title')} aria-live="polite">
    {notices.map(notice => <div key={notice.id} className="notification-stack-item" role="presentation" data-notification-id={notice.id}>
      <TransientCard notice={notice} durationSeconds={durationSeconds} onDismiss={onDismiss} onOpen={onOpen} />
    </div>)}
  </div>, document.body);
}
