import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { TranscriptSelectionTools } from '@/modules/chat/transcript/TranscriptSelectionTools';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key.replace('transcriptSelection.', '') }) }));
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const width = this.getAttribute('role') === 'toolbar' ? 180 : 260;
    return DOMRect.fromRect({ width, height: 190 });
  });
});
afterEach(() => vi.restoreAllMocks());

test('offers quote and comment only for selected assistant prose', () => {
  Range.prototype.getBoundingClientRect = () => ({ left: 40, top: 60, right: 80, bottom: 80, width: 40, height: 20, x: 40, y: 60, toJSON: () => ({}) });
  Range.prototype.getClientRects = () => [{ left: 40, top: 60, right: 80, bottom: 80, width: 40, height: 20, x: 40, y: 60, toJSON: () => ({}) }] as unknown as DOMRectList;
  const onQuote = vi.fn(); const onComment = vi.fn();
  const view = render(<><div className="chat-messages-pane"><div data-scroll-key="assistant-row" className="chat-message assistant"><p className="prose">Agent response to inspect</p></div><div className="chat-message user"><p className="prose">User response</p></div></div><TranscriptSelectionTools quoteActive={false} onQuote={onQuote} onComment={onComment} onRemoveComment={vi.fn()} /></>);
  const text = view.container.querySelector('.assistant .prose')!.firstChild!;
  const range = document.createRange(); range.setStart(text, 0); range.setEnd(text, 5);
  window.getSelection()?.removeAllRanges(); window.getSelection()?.addRange(range);
  fireEvent.mouseUp(document);
  fireEvent.click(screen.getByRole('button', { name: 'quote' }));
  expect(onQuote).toHaveBeenCalledWith('Agent');
  expect(screen.queryByRole('button', { name: 'comment' })).toBeNull();
  view.unmount(); window.getSelection()?.removeAllRanges();
});

test('hides selection actions when the selected text crosses the header boundary', () => {
  Range.prototype.getBoundingClientRect = () => ({ left: 40, top: 60, right: 80, bottom: 80, width: 40, height: 20, x: 40, y: 60, toJSON: () => ({}) });
  Range.prototype.getClientRects = () => [{ left: 40, top: 60, right: 80, bottom: 80, width: 40, height: 20, x: 40, y: 60, toJSON: () => ({}) }] as unknown as DOMRectList;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('liquid-header')) return { top: 90, bottom: 110, left: 0, right: 320, width: 320, height: 20, x: 0, y: 90, toJSON: () => ({}) };
    if (this.classList.contains('chat-composer-shell')) return { top: 500, bottom: 550, left: 0, right: 320, width: 320, height: 50, x: 0, y: 500, toJSON: () => ({}) };
    return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) };
  });
  const view = render(<><header className="liquid-header" /><div className="chat-composer-shell" /><div className="chat-messages-pane"><div data-scroll-key="assistant-row" className="chat-message assistant"><p className="prose">Agent response to inspect</p></div></div><TranscriptSelectionTools quoteActive={false} onQuote={vi.fn()} onComment={vi.fn()} onRemoveComment={vi.fn()} /></>);
  const text = view.container.querySelector('.assistant .prose')!.firstChild!;
  const range = document.createRange(); range.setStart(text, 0); range.setEnd(text, 5);
  window.getSelection()?.removeAllRanges(); window.getSelection()?.addRange(range);
  fireEvent.mouseUp(document);
  expect(screen.queryByRole('button', { name: 'quote' })).toBeNull();
  view.unmount(); window.getSelection()?.removeAllRanges();
});

test('confirms an anchored comment and lets its collapsed marker reopen or delete it', () => {
  Range.prototype.getBoundingClientRect = () => ({ left: 40, top: 60, right: 80, bottom: 80, width: 40, height: 20, x: 40, y: 60, toJSON: () => ({}) });
  Range.prototype.getClientRects = () => [{ left: 40, top: 60, right: 80, bottom: 80, width: 40, height: 20, x: 40, y: 60, toJSON: () => ({}) }] as unknown as DOMRectList;
  const onComment = vi.fn(); const onRemoveComment = vi.fn();
  const view = render(<><div className="chat-messages-pane"><div data-scroll-key="assistant-row" className="chat-message assistant"><p className="prose">Agent response to inspect</p></div></div><TranscriptSelectionTools quoteActive={false} onQuote={vi.fn()} onComment={onComment} onRemoveComment={onRemoveComment} /></>);
  const text = view.container.querySelector('.assistant .prose')!.firstChild!;
  const range = document.createRange(); range.setStart(text, 0); range.setEnd(text, 5);
  window.getSelection()?.removeAllRanges(); window.getSelection()?.addRange(range);
  fireEvent.mouseUp(document);
  fireEvent.click(screen.getByRole('button', { name: 'comment' }));
  expect(Number.parseFloat((screen.getByPlaceholderText('placeholder').closest('.fixed') as HTMLElement).style.top)).toBeGreaterThanOrEqual(80);
  const commentBox = screen.getByPlaceholderText('placeholder');
  fireEvent.change(commentBox, { target: { value: 'Please explain this.' } });
  fireEvent.keyDown(commentBox, { key: 'Enter', shiftKey: true });
  expect(onComment).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'done' }));
  expect(onComment).toHaveBeenCalledWith(expect.objectContaining({ quote: 'Agent', text: 'Please explain this.' }));
  fireEvent.click(screen.getByRole('button', { name: 'editComment' }));
  expect(screen.getByDisplayValue('Please explain this.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'removeComment' }));
  expect(onRemoveComment).toHaveBeenCalledWith(onComment.mock.calls[0][0].id);
  view.unmount(); window.getSelection()?.removeAllRanges();
});

test('places the whole measured comment above its text, rather than assuming a shorter editor height', () => {
  const bounds = DOMRect.fromRect({ x: 40, y: 500, width: 80, height: 20 });
  Range.prototype.getBoundingClientRect = () => bounds;
  Range.prototype.getClientRects = () => [bounds] as unknown as DOMRectList;
  const view = render(<><div className="chat-messages-pane"><div data-scroll-key="assistant-row" className="chat-message assistant"><p className="prose">Agent response to inspect</p></div></div><TranscriptSelectionTools quoteActive={false} onQuote={vi.fn()} onComment={vi.fn()} onRemoveComment={vi.fn()} /></>);
  const range = document.createRange(); range.selectNodeContents(view.container.querySelector('.prose')!);
  window.getSelection()?.removeAllRanges(); window.getSelection()?.addRange(range);
  fireEvent.mouseUp(document);
  fireEvent.click(screen.getByRole('button', { name: 'comment' }));
  const editor = screen.getByRole('dialog');
  expect(Number.parseFloat(editor.style.top) + editor.getBoundingClientRect().height).toBeLessThanOrEqual(bounds.top - 8);
  view.unmount(); window.getSelection()?.removeAllRanges();
});
