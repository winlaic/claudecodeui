import { useState } from 'react';
import { ChevronRight, CircleAlert } from 'lucide-react';

import { Markdown } from '@/modules/chat/transcript/Markdown';
import { useIsExportingTranscript } from '@/modules/chat/context/TranscriptRenderContext';

type ToolErrorDisplayProps = {
  content: string;
  label: string;
};

/** MessageComponent uses the shared disclosure to keep failed tool details available. */
export function ToolErrorDisplay({ content, label }: ToolErrorDisplayProps) {
  const isExporting = useIsExportingTranscript();
  // Error details expand on demand, with the same behaviour as successful tools.
  const [open, setOpen] = useState(false);
  const showContent = open || isExporting;
  return (
    <div className="transcript-disclosure" data-state={showContent ? 'open' : 'closed'}>
      <button type="button" aria-expanded={showContent} onClick={() => setOpen(current => !current)}
        className="transcript-disclosure-header">
        <CircleAlert aria-hidden className="transcript-disclosure-icon text-destructive" />
        <span className="shrink-0 font-medium text-destructive">{label}</span>
        <span className="transcript-disclosure-title">{showContent ? '' : content.trim()}</span>
        <ChevronRight aria-hidden className="transcript-disclosure-chevron" />
      </button>
      {showContent && (
        <div className="transcript-disclosure-content text-sm">
          <Markdown className="prose prose-sm max-w-none dark:prose-invert">{content}</Markdown>
        </div>
      )}
    </div>
  );
}
