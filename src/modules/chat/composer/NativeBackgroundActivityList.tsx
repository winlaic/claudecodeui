import { Bot, Terminal, Square, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { NativeSessionActivity } from '@/shared/types';

/** BackgroundActivityMenu displays each native task once, with its confirmed state and independent stop control. */
export function NativeBackgroundActivityList({ activities, stoppingId, onStop }: {
  activities: NativeSessionActivity[];
  stoppingId: string | null;
  onStop: (activity: NativeSessionActivity) => void;
}) {
  const { t } = useTranslation('chat');
  return <div className="space-y-1.5">
    {activities.map((activity) => {
      const Icon = activity.kind === 'agent' ? Bot : Terminal;
      const running = activity.status === 'running';
      return <div key={activity.id} className="group flex min-w-0 items-start gap-2.5 rounded-xl border border-border/40 bg-muted/20 p-3 transition-colors hover:bg-muted/40">
        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${activity.kind === 'agent' ? 'bg-violet-500/10 text-violet-600 dark:text-violet-400' : 'bg-blue-500/10 text-blue-600 dark:text-blue-400'}`}><Icon className="h-4 w-4" /></span>
        <div className="min-w-0 flex-1">
          <p title={activity.label} className="line-clamp-2 break-words text-xs font-medium leading-5">{activity.label}</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
            <span className={`inline-flex items-center gap-1 ${running ? 'text-blue-600 dark:text-blue-400' : ''}`}><span className={`h-1.5 w-1.5 rounded-full ${running ? 'bg-blue-500' : 'bg-muted-foreground/40'}`} />{t(`nativeActivity.state.${activity.status}`)}</span>
            <span>{t(`nativeActivity.kind.${activity.kind}`)}</span>
            {activity.cpuPercent != null && <span>CPU {activity.cpuPercent}%</span>}
          </div>
          {activity.cwd && <p title={activity.cwd} className="mt-1 truncate text-[10px] text-muted-foreground/70">{activity.cwd}</p>}
        </div>
        {running && <button type="button" disabled={stoppingId !== null} onClick={() => onStop(activity)}
          aria-label={t('backgroundActivities.stopTask', { name: activity.label })}
          className="mt-0.5 flex shrink-0 items-center gap-1 rounded-md border border-border/50 bg-background/60 px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:border-destructive/30 hover:bg-destructive/10 hover:text-destructive disabled:opacity-50">
          {stoppingId === activity.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Square className="h-3 w-3" />}
          {stoppingId === activity.id ? t('backgroundActivities.stopping') : t('backgroundActivities.stop')}
        </button>}
      </div>;
    })}
  </div>;
}
