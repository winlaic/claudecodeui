import type { TranscriptComment } from '@/shared/types';

const asMarkdownQuote = (text: string) => `> ${text.trim().replace(/\r\n?/g, '\n').split('\n').join('\n> ')}`;

/** Builds separate Markdown blocks for selected quotes, comments and the reply body. */
export function formatTranscriptAnnotations(body: string, quote: string, comments: TranscriptComment[]): string {
  if (!quote.trim() && !comments.some(comment => comment.text.trim())) return body;
  return [
    quote.trim() ? asMarkdownQuote(quote) : '',
    ...comments.filter(comment => comment.text.trim()).map(comment => `${asMarkdownQuote(comment.quote)}\n\n${comment.text.trim()}`),
    body.trim(),
  ].filter(Boolean).join('\n\n');
}
