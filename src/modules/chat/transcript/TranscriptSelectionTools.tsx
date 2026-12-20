import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { HTMLAttributes } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { MessageSquarePlus, Quote, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { TranscriptComment } from '@/shared/types';

type Anchor = { range: Range; quote: string; anchorKey: string };
type Positioned = Anchor & { id: string; text: string; open: boolean };

function visibleBounds() {
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  const header = document.querySelector('.liquid-header')?.getBoundingClientRect().bottom ?? top;
  const composer = document.querySelector('.chat-composer-shell')?.getBoundingClientRect().top ?? window.innerHeight;
  return { left, right: Math.min(window.innerWidth, left + (viewport?.width ?? window.innerWidth)),
    top: Math.max(top, header), bottom: Math.min(top + (viewport?.height ?? window.innerHeight), composer) };
}

function place(range: Range, width: number, height: number) {
  const bounds = range.getBoundingClientRect();
  const safe = visibleBounds();
  const centeredLeft = Math.max(safe.left + 8, Math.min(safe.right - width - 8, bounds.left + bounds.width / 2 - width / 2));
  const centeredTop = Math.max(safe.top + 8, Math.min(safe.bottom - height - 8, bounds.top + bounds.height / 2 - height / 2));
  return [
    { left: centeredLeft, top: bounds.top - height - 8 },
    { left: centeredLeft, top: bounds.bottom + 8 },
    { left: bounds.left - width - 8, top: centeredTop },
    { left: bounds.right + 8, top: centeredTop },
  ].find(candidate => candidate.left >= safe.left + 8 && candidate.top >= safe.top + 8
    && candidate.left + width <= safe.right - 8 && candidate.top + height <= safe.bottom - 8
    && (candidate.left + width <= bounds.left || candidate.left >= bounds.right || candidate.top + height <= bounds.top || candidate.top >= bounds.bottom));
}

function SelectionPopover({ range, children, className, ...props }: HTMLAttributes<HTMLDivElement> & { range: Range }) {
  const element = useRef<HTMLDivElement>(null);
  // Position only after measuring the complete surface, including its header, padding and actions.
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const measure = useCallback(() => {
    const rect = element.current?.getBoundingClientRect();
    if (rect?.width && rect.height) setSize(previous => previous?.width === rect.width && previous.height === rect.height ? previous : { width: rect.width, height: rect.height });
  }, []);
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => flushSync(measure));
    if (element.current) observer.observe(element.current);
    return () => observer.disconnect();
  }, [measure]);
  const position = size ? place(range, size.width, size.height) : undefined;
  const isPositioned = Boolean(position);
  useLayoutEffect(() => {
    if (isPositioned && props.role === 'dialog') element.current?.querySelector('textarea')?.focus({ preventScroll: true });
  }, [isPositioned, props.role]);
  const safe = visibleBounds();
  return <div {...props} ref={element} className={`${className} [&_button]:transition-colors [&_textarea]:transition-colors`} style={{ left: position?.left ?? safe.left + 8, top: position?.top ?? safe.top + 8,
    visibility: position ? 'visible' : 'hidden', maxWidth: Math.max(0, safe.right - safe.left - 16) }}>{children}</div>;
}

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
  const hasAnchors = Boolean(selection || comments.length || quoteHighlights.length);

  const rangeRects = (range: Range) => Array.from(range.getClientRects()).filter(bounds => bounds.width > 0 && bounds.height > 0);
  const isRangeVisible = (range: Range) => {
    const safe = visibleBounds();
    const rects = rangeRects(range);
    return rects.length > 0 && rects.every(bounds => bounds.top >= safe.top && bounds.bottom <= safe.bottom
      && bounds.left >= safe.left && bounds.right <= safe.right);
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
    // Composer growth and transcript reflow move ranges even without a scroll event.
    const observer = !hasAnchors || typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => flushSync(refreshLayout));
    document.querySelectorAll('.liquid-header,.chat-composer-shell,.chat-messages-pane,.chat-messages-pane > div').forEach(element => observer?.observe(element));
    return () => {
      observer?.disconnect();
      document.removeEventListener('mouseup', readSelection);
      document.removeEventListener('touchend', readSelection);
      document.removeEventListener('scroll', refreshLayout, true);
      window.removeEventListener('resize', refreshLayout);
      window.visualViewport?.removeEventListener('resize', refreshLayout);
      window.visualViewport?.removeEventListener('scroll', refreshLayout);
      document.removeEventListener('selectionchange', readSelection);
    };
  }, [refreshLayout, hasAnchors]);

  useEffect(() => { if (!quoteActive) setQuoteHighlights([]); }, [quoteActive]);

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
    {selection && isRangeVisible(selection.range) && <SelectionPopover range={selection.range} role="toolbar" className="fixed z-[100] flex items-center gap-1 rounded-full border border-border/70 bg-popover/95 p-1 shadow-lg backdrop-blur-xl"
      onMouseDown={event => event.preventDefault()}>
      <button type="button" className="flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium hover:bg-muted" onClick={addQuote}><Quote className="h-3.5 w-3.5" />{t('transcriptSelection.quote')}</button>
      <button type="button" className="flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium hover:bg-muted" onClick={addComment}><MessageSquarePlus className="h-3.5 w-3.5" />{t('transcriptSelection.comment')}</button>
    </SelectionPopover>}
    {comments.map(comment => {
      if (!isRangeVisible(comment.range)) return null;
      return comment.open ? <SelectionPopover key={comment.id} range={comment.range} role="dialog" aria-label={t('transcriptSelection.comment')} className="fixed z-[100] w-[min(260px,calc(100vw-16px))] rounded-2xl border border-border/70 bg-popover/95 p-3 shadow-xl backdrop-blur-xl">
        <div className="mb-2 flex items-center justify-between text-xs font-medium text-muted-foreground"><span className="truncate">“{comment.quote}”</span><button type="button" aria-label={t('transcriptSelection.removeComment')} className="rounded-md p-1 hover:bg-muted" onClick={() => removeComment(comment.id)}><X className="h-3.5 w-3.5" /></button></div>
        <textarea value={comment.text} onChange={event => updateComment(comment.id, { text: event.target.value })} onKeyDown={event => { if (event.key !== 'Enter') return; if (event.shiftKey) return; event.preventDefault(); if (comment.text.trim()) { onComment({ id: comment.id, quote: comment.quote, text: comment.text.trim(), anchorKey: comment.anchorKey }); updateComment(comment.id, { open: false }); } }} placeholder={t('transcriptSelection.placeholder')} className="h-16 w-full resize-none rounded-lg bg-muted/60 px-2.5 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        <div className="mt-2 flex justify-end"><button type="button" disabled={!comment.text.trim()} className="rounded-full bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-40" onClick={() => { onComment({ id: comment.id, quote: comment.quote, text: comment.text.trim(), anchorKey: comment.anchorKey }); updateComment(comment.id, { open: false }); }}>{t('transcriptSelection.done')}</button></div>
      </SelectionPopover> : <SelectionPopover key={comment.id} range={comment.range} className="fixed z-[100] flex h-8 items-center gap-1 rounded-full border border-border/70 bg-popover/95 p-1 text-primary shadow-lg backdrop-blur-xl"><button type="button" aria-label={t('transcriptSelection.editComment')} className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-muted" onClick={() => updateComment(comment.id, { open: true })}><MessageSquarePlus className="h-4 w-4" /></button><button type="button" aria-label={t('transcriptSelection.removeComment')} className="flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-destructive" onClick={() => removeComment(comment.id)}><X className="h-3.5 w-3.5" /></button></SelectionPopover>;
    })}
  </>, document.body);
}
