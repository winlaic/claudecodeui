import { useId } from 'react';
import type { TFunction } from 'i18next';

import { usePendingQuestionSessionIdSet } from '@/shared/context/SessionProtectionContext';

/** Both sidebar lists separate pending/unread color from execution breathing and the row's existing selection tint. */
export function useSessionRowGlow(sessionId: string, unread: boolean, working: boolean, t: TFunction) {
  const statusId = useId();
  const pendingQuestions = usePendingQuestionSessionIdSet().has(sessionId);
  const color = pendingQuestions ? 'orange' : unread ? 'green' : 'neutral';
  const contentLabel = pendingQuestions
    ? t('tooltips.pendingQuestionsGlow', { defaultValue: 'Unanswered questions' })
    : unread ? t('tooltips.unreadContentGlow', { defaultValue: 'Unread content' })
      : t('tooltips.readContentGlow', { defaultValue: 'No unread content' });
  const activityLabel = working
    ? t('tooltips.workingGlow', { defaultValue: 'Agent working, including background tasks' })
    : t('tooltips.idleGlow', { defaultValue: 'Agent idle' });
  return { color, working, statusId, statusLabel: `${contentLabel} · ${activityLabel}` };
}
