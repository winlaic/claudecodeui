import React from 'react';
import { ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '@/shared/ui';
import { cn } from '@/shared/utils';
import { useIsExportingTranscript } from '@/modules/chat/context/TranscriptRenderContext';
import { ToolIcon } from '@/modules/chat/tools/ToolIcon';

type CollapsibleSectionProps = {
  title: string;
  /** Extra classes for the title, clickable or not. */
  titleClassName?: string;
  toolName?: string;
  toolCategory?: string;
  open?: boolean;
  action?: React.ReactNode;
  badge?: React.ReactNode;
  onTitleClick?: () => void;
  children: React.ReactNode;
  className?: string;
};

/**
 * Reusable collapsible section with consistent styling.
 *
 * Used by chat's CollapsibleDisplay so every expandable tool block shares one
 * header, chevron and border treatment.
 */
export const CollapsibleSection: React.FC<CollapsibleSectionProps> = ({
  title,
  titleClassName,
  toolName,
  toolCategory,
  open = false,
  action,
  badge,
  onTitleClick,
  children,
  className = '',
}) => {
  // A document has no chevron to click, so a section that stays collapsed in
  // an export is simply content the reader can never reach.
  const isExporting = useIsExportingTranscript();
  const { t } = useTranslation('chat');

  return (
    <Collapsible defaultOpen={open || isExporting} className={cn('transcript-disclosure group/section', className)}>
      {/* When there's a clickable title (Edit/Write), only the chevron toggles collapse */}
      {onTitleClick ? (
        <div className="transcript-disclosure-header transcript-sticky-header">
          <ToolIcon toolName={toolName || ''} category={toolCategory} />
          {toolName && (
            <span className="flex-shrink-0 font-medium text-muted-foreground">{toolName}</span>
          )}
          <button
            onClick={onTitleClick}
            className={cn(
              'transcript-disclosure-title font-mono transition-colors hover:text-foreground hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              titleClassName,
            )}
          >
            {title}
          </button>
          {badge && <span className="ml-auto flex-shrink-0">{badge}</span>}
          {action && <span className="ml-1 flex-shrink-0">{action}</span>}
          <CollapsibleTrigger aria-label={`${t('tools.viewDiff')} ${title}`} className="shrink-0 rounded p-0.5 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronRight aria-hidden className="transcript-disclosure-chevron" />
          </CollapsibleTrigger>
        </div>
      ) : (
        <CollapsibleTrigger className="transcript-disclosure-header transcript-sticky-header">
          <ToolIcon toolName={toolName || ''} category={toolCategory} />
          {toolName && (
            <span className="flex-shrink-0 font-medium">{toolName}</span>
          )}
          <span className={cn('transcript-disclosure-title', titleClassName)}>{title}</span>
          {badge && <span className="ml-auto flex-shrink-0">{badge}</span>}
          {action && <span className="ml-1 flex-shrink-0">{action}</span>}
          <ChevronRight aria-hidden className="transcript-disclosure-chevron" />
        </CollapsibleTrigger>
      )}

      <CollapsibleContent>
        <div className="transcript-disclosure-content">
          {children}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
};
