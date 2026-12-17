import { Bell, Loader2, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { SessionNotificationCard } from '@/modules/session-notifications/SessionNotificationCard';
import { useOptionalSessionNotificationActions } from '@/modules/session-notifications/context/SessionNotificationActionsContext';
import { useNotificationHistory } from '@/modules/session-notifications/hooks/useNotificationHistory';
import { useNotificationStackMotion } from '@/modules/session-notifications/hooks/useNotificationStackMotion';

const emptySubscription = () => () => {};

/** Quick-settings-panel mounts this durable center; card navigation and transient dismissal are provided by the workspace notification module. */
export function NotificationCenter({ onOpen }: { onOpen?: () => void }) {
  const { t } = useTranslation('settings');
  const actions = useOptionalSessionNotificationActions();
  const history = useNotificationHistory(actions?.subscribe ?? emptySubscription);
  const stackRef = useNotificationStackMotion();
  // Prevent duplicate clear clicks without disabling independent card navigation.
  const [clearing, setClearing] = useState(false);
  const clearAll = async () => {
    setClearing(true);
    try { const through = await history.clearAll(); if (through !== null) actions?.clearPopups(through); }
    finally { setClearing(false); }
  };
  return <div className="notification-center">
    <div className="notification-center-toolbar">
      <span>{t('notifications.center.recent')}</span>
      <button type="button" className="notification-center-clear" disabled={clearing || !history.items.length} onClick={() => { void clearAll(); }}>
        {clearing ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />} {t('notifications.center.clearAll')}
      </button>
    </div>
    <div className="notification-center-scroll">
      {history.error && <div role="alert" className="notification-center-error">{t(`notifications.center.${history.error}`)}
        <button type="button" onClick={() => { void history.refresh(undefined, true); }}>{t('notifications.center.retry')}</button>
      </div>}
      <div ref={stackRef} role="list" aria-label={t('notifications.center.title')} className="notification-center-list">
        {history.items.map(notice => <div key={notice.id} className="notification-stack-item" role="presentation" data-notification-id={notice.id}>
          <SessionNotificationCard notice={notice} onOpen={value => { actions?.openNotice(value); onOpen?.(); }}
            onDismiss={() => { void history.remove(notice).then(removed => { if (removed) actions?.dismissPopup(notice.id); }); }} />
        </div>)}
      </div>
      {!history.items.length && !history.loading && !history.error && <div className="notification-center-empty">
        <span className="notification-center-empty-icon"><Bell size={25} strokeWidth={1.5} /></span>
        <strong>{t('notifications.center.empty')}</strong><p>{t('notifications.center.emptyDescription')}</p>
      </div>}
      {history.loading && <div className="notification-center-loading"><Loader2 size={16} className="animate-spin" />{t('notifications.center.loading')}</div>}
      {history.hasMore && <button type="button" className="notification-center-more" disabled={history.loading} onClick={() => { void history.loadMore(); }}>{t('notifications.center.more')}</button>}
    </div>
  </div>;
}
