import type { TranscriptReadingPosition } from '@/shared/types';

/** Builds a glyph range at a DOM text offset, independent of how Markdown divides the text into nodes. */
function textRange(block: HTMLElement, offset: number): Range | null {
  if (!Number.isInteger(offset) || offset < 0) return null;
  const walker = block.ownerDocument.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let remaining = offset;
  let lastText: Text | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    if (remaining < text.length) {
      const range = block.ownerDocument.createRange();
      range.setStart(text, remaining);
      range.setEnd(text, remaining + 1);
      return range;
    }
    remaining -= text.length;
    if (text.length) lastText = text;
  }
  if (remaining !== 0 || !lastText) return null;
  const range = block.ownerDocument.createRange();
  range.setStart(lastText, lastText.length - 1); range.setEnd(lastText, lastText.length);
  return range;
}

function visibleRect(range: Range | null): DOMRect | null {
  if (!range || typeof range.getBoundingClientRect !== 'function') return null;
  const rect = range.getBoundingClientRect();
  return rect.height > 0 ? rect : null;
}

/** The transcript controller resolves a character at the touch or visible reading point, instead of the distant paragraph origin. */
export function captureTranscriptTextAnchor(row: HTMLElement, x: number, y: number, selector: string) {
  const document = row.ownerDocument;
  const caret = document.caretPositionFromPoint?.(x, y);
  const range = caret?.offsetNode.nodeType === Node.TEXT_NODE ? null : document.caretRangeFromPoint?.(x, y);
  const node = range?.startContainer ?? caret?.offsetNode;
  const offset = range?.startOffset ?? caret?.offset;
  if (!node || node.nodeType !== Node.TEXT_NODE || offset === undefined || !row.contains(node)) return null;
  const candidate = node.parentElement?.closest<HTMLElement>(selector);
  const block = candidate && row.contains(candidate) ? candidate : row;
  const prefix = document.createRange(); prefix.setStart(block, 0); prefix.setEnd(node, offset);
  const textOffset = prefix.toString().length;
  // Carets at a hard line break can address an invisible newline. The preceding glyph supplies the same reading line.
  const rect = visibleRect(textRange(block, textOffset)) ?? visibleRect(textRange(block, textOffset - 1));
  if (!rect) return null;
  const blockIndex = block === row ? -1 : Array.from(row.querySelectorAll<HTMLElement>(selector)).indexOf(block);
  return { blockIndex: blockIndex >= 0 ? blockIndex : null, textOffset, rect };
}

/** The controller resolves a saved character against current nodes after prepend, rerender or font/layout changes. */
export function readTranscriptAnchorRect(row: HTMLElement, anchor: Pick<TranscriptReadingPosition, 'blockIndex' | 'textOffset'>, selector: string): DOMRect {
  const block = anchor.blockIndex === null ? row : row.querySelectorAll<HTMLElement>(selector)[anchor.blockIndex] ?? row;
  return anchor.textOffset === undefined ? block.getBoundingClientRect()
    : visibleRect(textRange(block, anchor.textOffset)) ?? visibleRect(textRange(block, anchor.textOffset - 1)) ?? block.getBoundingClientRect();
}
