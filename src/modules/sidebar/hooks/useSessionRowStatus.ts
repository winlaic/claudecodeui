import { useId } from 'react';
import type { TFunction } from 'i18next';

import { usePendingQuestionSessionIdSet } from '@/shared/context/SessionProtectionContext';

/** Project, recent and pinned rows share status tint and execution state independently of navigation selection. */
export function useSessionRowStatus(sessionId: string, unread: boolean, working: boolean, t: TFunction) {
  const statusId = useId();
  const pendingQuestions = usePendingQuestionSessionIdSet().has(sessionId);
  const tone = pendingQuestions ? 'orange' : working || unread ? 'green' : 'neutral';
  const contentLabel = pendingQuestions
    ? t('tooltips.pendingQuestionsGlow', { defaultValue: 'Unanswered questions' })
    : unread ? t('tooltips.unreadContentGlow', { defaultValue: 'Unread content' })
      : t('tooltips.readContentGlow', { defaultValue: 'No unread content' });
  const activityLabel = working
    ? t('tooltips.workingGlow', { defaultValue: 'Agent working, including background tasks' })
    : t('tooltips.idleGlow', { defaultValue: 'Agent idle' });
  return { tone, working, statusId, statusLabel: `${contentLabel} · ${activityLabel}` };
}
