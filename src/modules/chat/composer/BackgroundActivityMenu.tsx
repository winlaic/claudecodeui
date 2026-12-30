import { useCallback, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Activity, X, RefreshCw, UsersRound } from 'lucide-react';

import { LiquidGlassButton as Button } from '@/shared/ui/LiquidGlass';
import type { ComposerBackgroundContext } from '@/shared/types';
import { useComposerMenuAnchor } from '@/modules/chat/hooks/useComposerMenuAnchor';
import { useNativeBackgroundActivities } from '@/modules/chat/hooks/useNativeBackgroundActivities';
import { ComposerMenuSurface } from '@/modules/chat/composer/ComposerMenuPrimitives';
import { NativeBackgroundActivityList } from '@/modules/chat/composer/NativeBackgroundActivityList';

/** ChatComposer exposes native background tasks in a bounded popover, with a live count even while it is closed. */
export function BackgroundActivityMenu({ context }: { context: ComposerBackgroundContext }) {
  const { t } = useTranslation('chat');
  // The popover's visibility is independent of the transcript, input draft and provider settings.
  const [isOpen, setIsOpen] = useState(false);
  const close = useCallback(() => setIsOpen(false), []);
  const { triggerRef, menuRef, anchor, updateAnchor } = useComposerMenuAnchor(isOpen, close, 384);
  const native = useNativeBackgroundActivities(context.sessionId, context.available, isOpen, context.onRefresh);
  const count = native.activities.filter((activity) => activity.status === 'running').length;
  const agentCount = native.activities.filter(activity => activity.kind === 'agent' && activity.status === 'running').length;
  const { refresh } = native;
  useEffect(() => {
    if (!context.agentRevision) return;
    // Coalesce sibling events emitted together, including start/completion pairs.
    const timer = setTimeout(() => void refresh(true), 180);
    return () => clearTimeout(timer);
  }, [context.agentRevision, refresh]);
  const title = t('backgroundActivities.title');

  return <>
    <Button variant="glass" size="lg" icon={agentCount ? undefined : <><Activity />{count > 0 && <span data-glass-halo="off" aria-label={t('backgroundActivities.runningCount', { count })}
      className="composer-count-badge">{count}</span>}</>} ref={triggerRef} type="button" aria-label={title}
      aria-description={agentCount ? t('agentGroup.active', { count: agentCount }) : undefined}
      title={agentCount ? t('agentGroup.active', { count: agentCount }) : title} aria-haspopup="dialog" aria-expanded={isOpen}
      disabled={!context.sessionId} onClick={() => { updateAnchor(); setIsOpen((current) => !current); }}
      className={`composer-toolbar-button relative flex items-center justify-center ${agentCount ? 'composer-agent-trigger' : ''}`}>
      {agentCount > 0 && <span className="inline-flex items-center gap-1.5">
        <UsersRound aria-hidden="true" size={16} />
        <span className="agent-long">{t('agentGroup.active', { count: agentCount })}</span>
        <span className="agent-short">{agentCount}</span>
      </span>}
    </Button>
    {isOpen && anchor && createPortal(
      <ComposerMenuSurface anchor={anchor} menuRef={menuRef} ariaLabel={title} role="dialog">
        <div className="flex items-center justify-between gap-3 border-b border-border/50 px-3 py-2.5">
          <div><p className="text-xs font-semibold">{title}</p><p className="mt-0.5 text-[11px] text-muted-foreground">{t('backgroundActivities.runningCount', { count })}</p></div>
          <div className="flex gap-1">
            <button type="button" aria-label={t('backgroundActivities.refresh')} title={t('backgroundActivities.refresh')} onClick={() => void native.refresh(true)} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><RefreshCw className="h-3.5 w-3.5" /></button>
            <button type="button" aria-label={t('backgroundActivities.close')} title={t('backgroundActivities.close')} onClick={close} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><X className="h-3.5 w-3.5" /></button>
          </div>
        </div>
        <div className="max-h-[min(50vh,20rem)] overflow-y-auto overscroll-contain p-2">
          {native.error && <p role="alert" className="mb-2 rounded-lg bg-destructive/5 p-2 text-xs text-destructive">{native.error}</p>}
          <NativeBackgroundActivityList activities={native.activities} stoppingId={native.stoppingId} onStop={(activity) => void native.stop(activity)} />
          {!native.activities.length && <div className="flex flex-col items-center gap-2 px-6 py-7 text-center text-muted-foreground"><Activity className="h-6 w-6 opacity-40" /><p className="text-xs">{t('backgroundActivities.empty')}</p></div>}
        </div>
      </ComposerMenuSurface>, document.body,
    )}
  </>;
}
