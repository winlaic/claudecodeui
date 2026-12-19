import { useState } from 'react';
import { ChevronRight, Monitor, Wrench } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Collapsible, CollapsibleTrigger } from '@/shared/ui';
import type { ToolStatus } from '@/shared/types';
import { useIsExportingTranscript } from '@/modules/chat/context/TranscriptRenderContext';
import { parseToolPayload } from '@/modules/chat/utils/messageTransforms';
import { ToolStatusBadge } from '@/modules/chat/tools/ToolStatusBadge';

type ToolInvocationDisplayProps = {
  title: string;
  toolName: string;
  input: unknown;
  result?: { content?: unknown; isError?: boolean } | null;
  status: ToolStatus;
  showRawParameters?: boolean;
};

function formatPayload(value: unknown): string {
  if (typeof value === 'string') return value;
  return JSON.stringify(value, null, 2) ?? '';
}

/** Plain tool data stays literal, including HTML and Markdown returned by a tool. */
function PayloadText({ value }: { value: unknown }) {
  const isExporting = useIsExportingTranscript();
  return (
    <pre className={`rounded-md bg-muted/40 p-3 font-mono text-[11px] leading-5 text-foreground/80 whitespace-pre-wrap break-words ${isExporting ? '' : 'max-h-80 overflow-auto'}`}>
      <code>{formatPayload(value)}</code>
    </pre>
  );
}

/** The standard MCP content envelope is shared by many tool providers. */
function InvocationOutput({ value, depth = 0 }: { value: unknown; depth?: number }) {
  const { t } = useTranslation('chat');
  const parsed = parseToolPayload(value);
  const envelope = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? parsed as Record<string, unknown>
    : null;
  const blocks = Array.isArray(envelope?.content) ? envelope.content : Array.isArray(parsed) ? parsed : null;
  if (blocks?.length) {
    return (
      <div className="space-y-2">
        {blocks.map((block: unknown, index: number) => {
          const part = block && typeof block === 'object' ? block as Record<string, unknown> : null;
          if ((part?.type === 'text' || part?.type === 'inputText') && typeof part.text === 'string') {
            // Dynamic tools can carry an MCP envelope inside a text block.
            // Bound unwrapping so arbitrarily nested output stays inexpensive.
            return depth < 4 ? <InvocationOutput key={index} value={part.text} depth={depth + 1} /> : <PayloadText key={index} value={part.text} />;
          }
          if (part?.type === 'inputImage' && typeof part.imageUrl === 'string'
            && /^data:image\/(png|jpeg|gif|webp);base64,/.test(part.imageUrl)) {
            return <img key={index} src={part.imageUrl} alt={t('tools.invocation.image')}
              loading="lazy" className="max-h-96 max-w-full rounded-md object-contain" />;
          }
          if (part?.type === 'image' && typeof part.data === 'string'
            && typeof part.mimeType === 'string' && /^image\/(png|jpeg|gif|webp)$/.test(part.mimeType)) {
            return <img key={index} src={`data:${part.mimeType};base64,${part.data}`}
              alt={t('tools.invocation.image')} loading="lazy" className="max-h-96 max-w-full rounded-md object-contain" />;
          }
          return <PayloadText key={index} value={block} />;
        })}
      </div>
    );
  }
  if ((blocks && !blocks.length && envelope?.structuredContent == null) || parsed == null || parsed === '') {
    return <p className="text-xs text-muted-foreground/70">{t('tools.invocation.empty')}</p>;
  }
  return <PayloadText value={envelope?.structuredContent ?? parsed} />;
}

/** ToolRenderer uses one disclosure for a generic tool's input and matching result. */
export function ToolInvocationDisplay({ title, toolName, input, result, status, showRawParameters }: ToolInvocationDisplayProps) {
  const { t } = useTranslation('chat');
  const isExporting = useIsExportingTranscript();
  // Keep the reader's disclosure choice while a pending call receives its result.
  const [open, setOpen] = useState(false);
  const showDetails = open || isExporting;
  const record = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : null;
  const code = typeof record?.code === 'string' ? record.code : null;
  const parameters = record ? Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'title' && !(key === 'code' && code !== null))) : input;
  const hasParameters = record ? Object.keys(parameters as Record<string, unknown>).length > 0 : input != null && input !== '';
  // Choose the icon from the payload's capabilities, never the provider/tool name.
  const Icon = code !== null ? Monitor : Wrench;

  return (
    <Collapsible open={showDetails} onOpenChange={setOpen}
      className="group/invocation min-w-0 rounded-lg border border-transparent transition-colors data-[state=open]:border-border/60 data-[state=open]:bg-muted/10">
      <CollapsibleTrigger title={title}
        className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg px-2.5 py-1 text-left text-xs leading-5 text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0">
        <Icon aria-hidden className="h-4 w-4 shrink-0" />
        <span className={`min-w-0 flex-1 ${isExporting ? 'break-words' : 'truncate'}`}>{title}</span>
        {status !== 'completed' && <ToolStatusBadge status={status} />}
        <ChevronRight aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60 transition-transform group-data-[state=open]/invocation:rotate-90" />
      </CollapsibleTrigger>
      {showDetails && (
        <div className="space-y-3 border-t border-border/50 px-3 py-3">
          <div className="font-mono text-[11px] text-muted-foreground">{toolName}</div>
          {code !== null && (
            <section aria-label={t('tools.invocation.code')} className="space-y-1.5">
              <h4 className="text-[11px] font-medium text-muted-foreground">{t('tools.invocation.code')}</h4>
              <PayloadText value={code} />
            </section>
          )}
          {hasParameters && (
            <section aria-label={t('tools.invocation.input')} className="space-y-1.5">
              <h4 className="text-[11px] font-medium text-muted-foreground">{t('tools.invocation.input')}</h4>
              <PayloadText value={parameters} />
            </section>
          )}
          <section aria-label={t('tools.invocation.output')} className="space-y-1.5">
            <h4 className="text-[11px] font-medium text-muted-foreground">{t('tools.invocation.output')}</h4>
            {result && result.content != null && result.content !== '' ? (
              <InvocationOutput value={result.content} />
            ) : (
              <p className="text-xs text-muted-foreground/70">{t(result ? 'tools.invocation.empty' : 'tools.invocation.pending')}</p>
            )}
          </section>
          {showRawParameters && (
            <details className="text-[11px] text-muted-foreground">
              <summary className="cursor-pointer">{t('tools.viewRawParams')}</summary>
              <PayloadText value={input} />
            </details>
          )}
        </div>
      )}
    </Collapsible>
  );
}
