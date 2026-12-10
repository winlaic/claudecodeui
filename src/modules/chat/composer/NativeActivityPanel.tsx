import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import { Button } from '@/shared/ui';
import type { NativeSessionActivity } from '@/shared/types';

/** NativeSessionTools reads background activity independently of the foreground chat and stops one native-owned task. */
export function NativeActivityPanel({ sessionId, visible, onActivityChanged }: { sessionId: string; visible: boolean; onActivityChanged?: () => Promise<void> }) {
  const { t } = useTranslation('chat');
  // Native task state can change without a foreground run or history message.
  const [activities, setActivities] = useState<NativeSessionActivity[]>([]);
  // Each stop reports its own confirmation or failure without clearing the chat run.
  const [error, setError] = useState<string | null>(null);
  // Protects the same native task from duplicate stop commands while its result is pending.
  const [stopping, setStopping] = useState<string | null>(null);
  const activitySignature = useRef('');
  const refresh = useCallback(async () => {
    const { data } = await readApiJson<{ data: NativeSessionActivity[] }>(await api.sessionActivities.read(sessionId));
    setActivities(data);
  }, [sessionId]);
  useEffect(() => {
    if (!visible) return;
    let stopped = false;
    let reading = false;
    const read = async () => {
      if (reading) return;
      reading = true;
      try {
        const { data } = await readApiJson<{ data: NativeSessionActivity[] }>(await api.sessionActivities.read(sessionId));
        if (!stopped) {
          setActivities(data); setError(null);
          const signature = JSON.stringify(data.map((activity) => [activity.id, activity.status]));
          if (signature !== activitySignature.current) { activitySignature.current = signature; void onActivityChanged?.(); }
        }
      } catch (error) { if (!stopped) setError(error instanceof Error ? error.message : String(error)); }
      finally { reading = false; }
    };
    void read();
    const timer = setInterval(() => { void read(); }, 5_000);
    return () => { stopped = true; clearInterval(timer); };
  }, [visible, sessionId, onActivityChanged]);
  return <div className="mt-3 border-t pt-2">
    <p className="font-medium">{t('nativeActivity.title')}</p>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {!activities.length && <p className="text-muted-foreground">{t('nativeActivity.empty')}</p>}
    {activities.map((activity) => <div key={activity.id} className="mt-2 flex items-center gap-2">
      <div className="min-w-0 flex-1"><p className="break-words">{activity.label}</p><p className="text-xs text-muted-foreground">{t(`nativeActivity.kind.${activity.kind}`)} · {t(`nativeActivity.state.${activity.status}`)}{activity.cpuPercent === undefined || activity.cpuPercent === null ? '' : ` · CPU ${activity.cpuPercent}%`}</p></div>
      <Button size="sm" variant="outline" disabled={activity.status !== 'running' || stopping !== null} onClick={() => {
        setStopping(activity.id); setError(null);
        void api.sessionActivities.stop(sessionId, activity.id).then(readApiJson<{ data: { stopped: boolean } }>).then(async ({ data }) => {
          if (!data.stopped) throw new Error(t('nativeActivity.notStopped'));
          await refresh(); await onActivityChanged?.();
        }).catch((error) => setError(error instanceof Error ? error.message : String(error))).finally(() => setStopping(null));
      }}>{t('nativeActivity.stop')}</Button>
    </div>)}
  </div>;
}
