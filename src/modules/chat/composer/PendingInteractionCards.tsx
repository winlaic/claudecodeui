import type { ReactNode, RefObject } from 'react';

import '@/modules/chat/composer/asyncQuestionCards.css';

/** ComposerTranscriptOverlay gives questions and approvals one scroll container without sharing their state or submission paths. */
export function PendingInteractionCards({ children, containerRef }: {
  children: ReactNode;
  containerRef: RefObject<HTMLDivElement | null>;
}) {
  return <div ref={containerRef} className="async-question-cards"><div className="async-question-cards-content">
    {children}
  </div></div>;
}
