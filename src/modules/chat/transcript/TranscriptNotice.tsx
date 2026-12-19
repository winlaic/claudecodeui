import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import { Markdown } from '@/modules/chat/transcript/Markdown';
import { useIsExportingTranscript } from '@/modules/chat/context/TranscriptRenderContext';

type TranscriptNoticeProps = {
  icon: LucideIcon;
  label: string;
  busy?: boolean;
  isError?: boolean;
  summary?: string;
  children?: ReactNode;
};

/** MessageComponent uses the shared icon column for compaction, image and background notices. */
export function TranscriptNotice({ icon: Icon, label, busy, isError, summary, children }: TranscriptNoticeProps) {
  const isExporting = useIsExportingTranscript();
  const icon = <Icon aria-hidden className={`transcript-disclosure-icon mt-0.5 ${busy ? 'animate-spin motion-reduce:animate-none' : ''}`} />;
  const tone = isError ? 'text-destructive' : '';

  if (summary) {
    return (
      <details className="transcript-disclosure" open={isExporting || undefined}>
        <summary className={`transcript-disclosure-header ${tone}`}>
          {icon}
          <span className="transcript-disclosure-title">{label}</span>
          <ChevronRight aria-hidden className="transcript-disclosure-chevron" />
        </summary>
        <div className="transcript-disclosure-content">
          <Markdown className="prose prose-sm max-w-none dark:prose-invert">{summary}</Markdown>
        </div>
      </details>
    );
  }

  return (
    <div className="space-y-1">
      <div className={`transcript-inline-note ${tone}`}>
        {icon}
        <span className="min-w-0 break-words">{label}</span>
      </div>
      {children && <div className="transcript-notice-media">{children}</div>}
    </div>
  );
}
