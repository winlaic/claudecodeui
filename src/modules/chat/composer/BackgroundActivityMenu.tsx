import { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Activity, X, RefreshCw } from 'lucide-react';

import { Button } from '@/shared/ui';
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
  const title = t('backgroundActivities.title');

  return <>
    <Button glassInteraction variant="ghost" size={null} ref={triggerRef} type="button" aria-label={title} title={title} aria-haspopup="dialog" aria-expanded={isOpen}
      disabled={!context.sessionId} onClick={() => { updateAnchor(); setIsOpen((current) => !current); }}
      className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors disabled:opacity-50 ${isOpen ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}>
      <Activity className="h-4 w-4" />
      {count > 0 && <span aria-label={t('backgroundActivities.runningCount', { count })}
        className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-500 px-0.5 text-[10px] font-semibold tabular-nums text-white ring-2 ring-background">{count}</span>}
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
