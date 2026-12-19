import { useId } from 'react';
import type { TFunction } from 'i18next';

import { usePendingQuestionSessionIdSet } from '@/shared/context/SessionProtectionContext';

/** Project, recent and pinned rows share unread outcomes and unresolved actions independently of selection. */
export function useSessionRowStatus(sessionId: string, unread: boolean, failed: boolean, t: TFunction, working: 'foreground' | 'background' | false = false) {
  const statusId = useId();
  const pendingQuestions = usePendingQuestionSessionIdSet().has(sessionId);
  const status = failed ? 'failed' : pendingQuestions ? 'pending' : unread && !working ? 'completed' : 'neutral';
  const contentLabel = failed ? t('tooltips.failedSession', 'Run failed')
    : pendingQuestions ? t('tooltips.pendingQuestionsGlow', 'Action required')
      : unread && !working ? t('tooltips.unreadContentGlow', 'Unread completed work')
        : t('tooltips.readContentGlow', 'No unread activity');
  return { status, statusId, statusLabel: working ? `${contentLabel} · ${t(working === 'background' ? 'tooltips.backgroundWorkIndicator' : 'tooltips.workingGlow')}` : contentLabel };
}
