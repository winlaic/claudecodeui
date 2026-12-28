import type { ReactNode } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** Question and permission cards share a full-width disclosure target so an edge handle cannot block their only toggle. */
export function PendingInteractionCardHeader({ expanded, bodyId, onToggle, icon, children, actions }: {
  expanded: boolean;
  bodyId: string;
  onToggle: () => void;
  icon: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
}) {
  const { t } = useTranslation('chat');
  const label = expanded ? t('asyncQuestions.collapse', { defaultValue: 'Collapse' }) : t('asyncQuestions.expand', { defaultValue: 'Expand' });
  // The surrounding card owns the glass; a second glass button creates a nested pane.
  const chevron = expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />;
  return <header className="pending-interaction-card-heading"><button type="button" className="async-question-card-header pending-interaction-card-disclosure" onClick={onToggle}
    aria-label={actions ? undefined : label} title={label} aria-expanded={expanded} aria-controls={bodyId}>
    {icon}{children}
    {!actions && <span className="async-question-card-action" aria-hidden>{chevron}</span>}
  </button>
    {actions}
    {actions && <button type="button" className="async-question-card-action pending-interaction-card-disclosure" onClick={onToggle}
      aria-label={label} title={label} aria-expanded={expanded} aria-controls={bodyId}>{chevron}</button>}
  </header>;
}
