import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { MessageSquarePlus, Quote, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { TranscriptComment } from '@/shared/types';

type Anchor = { range: Range; quote: string; anchorKey: string };
type Positioned = Anchor & { id: string; text: string; open: boolean };

/** ChatMessagesPane offers quote and comment actions for selected assistant text. */
export function TranscriptSelectionTools({ onQuote, onComment, onRemoveComment, quoteActive }: {
  onQuote: (quote: string) => void;
  onComment: (comment: TranscriptComment) => void;
  onRemoveComment: (id: string) => void;
  quoteActive: boolean;
}) {
  const { t } = useTranslation('chat');
  // Selection and comment anchors must follow the live transcript as it scrolls.
  const [selection, setSelection] = useState<Anchor | null>(null);
  // DOM ranges keep each floating comment tied to the selected transcript text.
  const [comments, setComments] = useState<Positioned[]>([]);
  // A pending quote keeps its source highlighted until it is removed or sent.
  const [quoteHighlights, setQuoteHighlights] = useState<Anchor[]>([]);
  // Re-render floating controls when their transcript anchors move.
  const [, setLayoutVersion] = useState(0);
  const refreshLayout = useCallback(() => setLayoutVersion(version => version + 1), []);

  const visibleBounds = () => {
    const header = document.querySelector('.liquid-header')?.getBoundingClientRect().bottom ?? 0;
    const composer = document.querySelector('.chat-composer-shell')?.getBoundingClientRect().top ?? window.innerHeight;
    return { top: Math.max(0, header), bottom: Math.min(window.innerHeight, composer) };
  };
  const rangeRects = (range: Range) => Array.from(range.getClientRects()).filter(bounds => bounds.width > 0 && bounds.height > 0);
  const isRangeVisible = (range: Range) => {
    const safe = visibleBounds();
    const rects = rangeRects(range);
    return rects.length > 0 && rects.every(bounds => bounds.top >= safe.top && bounds.bottom <= safe.bottom
      && bounds.left >= 0 && bounds.right <= window.innerWidth);
  };

  useEffect(() => {
    const readSelection = () => {
      const active = window.getSelection();
      const text = active?.toString().trim() ?? '';
      const range = active?.rangeCount ? active.getRangeAt(0) : null;
      const common = range?.commonAncestorContainer;
      const element = common instanceof Element ? common : common?.parentElement;
      const prose = element?.closest('.prose');
      const anchorKey = prose?.closest('[data-scroll-key]')?.getAttribute('data-scroll-key');
      if (!text || !range || !prose || !anchorKey || !prose.closest('.chat-message.assistant') || !prose.closest('.chat-messages-pane')) { setSelection(null); return; }
      setSelection({ range: range.cloneRange(), quote: text, anchorKey });
    };
    document.addEventListener('mouseup', readSelection);
    document.addEventListener('touchend', readSelection);
    document.addEventListener('scroll', refreshLayout, true);
    window.addEventListener('resize', refreshLayout);
    window.visualViewport?.addEventListener('resize', refreshLayout);
    window.visualViewport?.addEventListener('scroll', refreshLayout);
    document.addEventListener('selectionchange', readSelection);
    return () => {
      document.removeEventListener('mouseup', readSelection);
      document.removeEventListener('touchend', readSelection);
      document.removeEventListener('scroll', refreshLayout, true);
      window.removeEventListener('resize', refreshLayout);
      window.visualViewport?.removeEventListener('resize', refreshLayout);
      window.visualViewport?.removeEventListener('scroll', refreshLayout);
      document.removeEventListener('selectionchange', readSelection);
    };
  }, [refreshLayout]);

  useEffect(() => { if (!quoteActive) setQuoteHighlights([]); }, [quoteActive]);

  const rect = (range: Range) => range.getBoundingClientRect();
  const place = (range: Range, width: number, height: number) => {
    const bounds = rect(range);
    const safe = visibleBounds();
    const centeredLeft = Math.max(8, Math.min(window.innerWidth - width - 8, bounds.left + bounds.width / 2 - width / 2));
    const centeredTop = Math.max(safe.top + 8, Math.min(safe.bottom - height - 8, bounds.top + bounds.height / 2 - height / 2));
    const candidates = [
      { left: centeredLeft, top: bounds.top - height - 8 },
      { left: centeredLeft, top: bounds.bottom + 8 },
      { left: bounds.left - width - 8, top: centeredTop },
      { left: bounds.right + 8, top: centeredTop },
    ];
    const clear = candidates.find(candidate => candidate.left >= 8 && candidate.top >= 8
      && candidate.left + width <= window.innerWidth - 8 && candidate.top >= safe.top + 8 && candidate.top + height <= safe.bottom - 8
      && (candidate.left + width <= bounds.left || candidate.left >= bounds.right || candidate.top + height <= bounds.top || candidate.top >= bounds.bottom));
    return clear ?? null;
  };
  const addQuote = () => {
    if (!selection) return;
    onQuote(selection.quote);
    setQuoteHighlights([selection]);
    setSelection(null);
    window.getSelection()?.removeAllRanges();
  };
  const addComment = () => {
    if (!selection) return;
    setComments(items => [...items, { ...selection, id: crypto.randomUUID(), text: '', open: true }]);
    setSelection(null);
    window.getSelection()?.removeAllRanges();
  };
  const updateComment = (id: string, change: Partial<Positioned>) => setComments(items => items.map(item => item.id === id ? { ...item, ...change } : item));
  const removeComment = (id: string) => {
    setComments(items => items.filter(item => item.id !== id));
    onRemoveComment(id);
  };

  if (typeof document === 'undefined') return null;
  return createPortal(<>
    {[...quoteHighlights, ...comments].filter(anchor => isRangeVisible(anchor.range)).flatMap((anchor, index) => rangeRects(anchor.range).map((bounds, rectIndex) => <div key={`${index}-${rectIndex}`}
      aria-hidden className="pointer-events-none fixed z-20 rounded-[3px] bg-foreground/[0.09]" style={{ left: bounds.left - 2, top: bounds.top, width: bounds.width + 4, height: bounds.height }} />))}
    {selection && isRangeVisible(selection.range) && place(selection.range, 180, 42) && <div className="fixed z-[100] flex items-center gap-1 rounded-full border border-border/70 bg-popover/95 p-1 shadow-lg backdrop-blur-xl"
      style={place(selection.range, 180, 42)!} onMouseDown={event => event.preventDefault()}>
      <button type="button" className="flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium hover:bg-muted" onClick={addQuote}><Quote className="h-3.5 w-3.5" />{t('transcriptSelection.quote')}</button>
      <button type="button" className="flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium hover:bg-muted" onClick={addComment}><MessageSquarePlus className="h-3.5 w-3.5" />{t('transcriptSelection.comment')}</button>
    </div>}
    {comments.map(comment => {
      const position = place(comment.range, comment.open ? 260 : 66, comment.open ? 132 : 34);
      if (!isRangeVisible(comment.range) || !position) return null;
      return comment.open ? <div key={comment.id} className="fixed z-[100] w-[min(260px,calc(100vw-16px))] rounded-2xl border border-border/70 bg-popover/95 p-3 shadow-xl backdrop-blur-xl" style={position}>
        <div className="mb-2 flex items-center justify-between text-xs font-medium text-muted-foreground"><span className="truncate">“{comment.quote}”</span><button type="button" aria-label={t('transcriptSelection.removeComment')} className="rounded-md p-1 hover:bg-muted" onClick={() => removeComment(comment.id)}><X className="h-3.5 w-3.5" /></button></div>
        <textarea autoFocus value={comment.text} onChange={event => updateComment(comment.id, { text: event.target.value })} onKeyDown={event => { if (event.key !== 'Enter') return; if (event.shiftKey) return; event.preventDefault(); if (comment.text.trim()) { onComment({ id: comment.id, quote: comment.quote, text: comment.text.trim(), anchorKey: comment.anchorKey }); updateComment(comment.id, { open: false }); } }} placeholder={t('transcriptSelection.placeholder')} className="h-16 w-full resize-none rounded-lg bg-muted/60 px-2.5 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        <div className="mt-2 flex justify-end"><button type="button" disabled={!comment.text.trim()} className="rounded-full bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-40" onClick={() => { onComment({ id: comment.id, quote: comment.quote, text: comment.text.trim(), anchorKey: comment.anchorKey }); updateComment(comment.id, { open: false }); }}>{t('transcriptSelection.done')}</button></div>
      </div> : <div key={comment.id} className="fixed z-[100] flex h-8 items-center gap-1 rounded-full border border-border/70 bg-popover/95 p-1 text-primary shadow-lg backdrop-blur-xl" style={position}><button type="button" aria-label={t('transcriptSelection.editComment')} className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-muted" onClick={() => updateComment(comment.id, { open: true })}><MessageSquarePlus className="h-4 w-4" /></button><button type="button" aria-label={t('transcriptSelection.removeComment')} className="flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-destructive" onClick={() => removeComment(comment.id)}><X className="h-3.5 w-3.5" /></button></div>;
    })}
  </>, document.body);
}
