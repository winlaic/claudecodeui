import { useTranslation } from 'react-i18next';

import { cn } from '@/shared/utils';
import type { ToolStatus } from '@/shared/types';

const NEUTRAL = 'bg-muted/50 text-muted-foreground/80';
const ATTENTION = 'bg-amber-500/10 text-amber-800 dark:text-amber-300';
const STATUS_COLORS: Record<ToolStatus, string> = {
  running: NEUTRAL,
  completed: NEUTRAL,
  cancelled: NEUTRAL,
  timedOut: ATTENTION,
  disallowed: ATTENTION,
  denied: ATTENTION,
  error: 'bg-red-500/10 text-red-700 dark:text-red-300',
};

type ToolStatusBadgeProps = {
  status: ToolStatus;
  className?: string;
};

/**
 * Used by chat's ToolRenderer, ToolInvocationDisplay, BashCommandDisplay and OneLineDisplay to label a
 * tool call's pending, running, error or denied state.
 */
export function ToolStatusBadge({ status, className }: ToolStatusBadgeProps) {
  const { t } = useTranslation('chat');
  return (
    <span
      className={cn(
        'inline-flex items-center rounded px-1.5 py-px text-[10px] font-medium',
        STATUS_COLORS[status],
        className,
      )}
    >
      {t('toolStatus.' + status)}
    </span>
  );
}
