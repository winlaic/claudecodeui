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
      {/* The whole row discloses; only the underlined file name keeps its separate preview action. */}
      {onTitleClick ? (
        <div className="transcript-disclosure-header relative">
          <CollapsibleTrigger aria-label={`${t('tools.viewDiff')} ${title}`} className="absolute inset-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          <span className="pointer-events-none"><ToolIcon toolName={toolName || ''} category={toolCategory} /></span>
          {toolName && (
            <span className="pointer-events-none flex-shrink-0 font-medium">{toolName}</span>
          )}
          <button
            type="button"
            onClick={onTitleClick}
            className={cn(
              'relative min-w-0 truncate font-mono underline decoration-muted-foreground/40 underline-offset-2 transition-colors hover:text-foreground focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              titleClassName,
            )}
          >
            {title}
          </button>
          <span className="pointer-events-none flex-1" />
          {badge && <span className="pointer-events-none flex-shrink-0">{badge}</span>}
          {action && <span className="relative ml-1 flex-shrink-0">{action}</span>}
          <ChevronRight aria-hidden className="transcript-disclosure-chevron pointer-events-none" />
        </div>
      ) : (
        <CollapsibleTrigger className="transcript-disclosure-header">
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
