import { forwardRef, useCallback, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type { ClipboardEvent, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Annotation, Compartment, EditorState, Transaction } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, invertedEffects, redo, undo } from '@codemirror/commands';

import type { ComposerEditorHandle, ComposerEditorKeyEvent, ComposerPasteFragment } from '@/shared/types';
import { createPasteField, replacePasteFragment, restorePasteFragments } from '@/modules/chat/composer/editor/pasteField';
import { readPasteDraft, writePasteDraft } from '@/modules/chat/composer/editor/pasteDrafts';
import { fileMentionDecorations, synchronizeEditorText } from '@/modules/chat/composer/editor/editorText';
import { PasteEditorPopover } from '@/modules/chat/composer/editor/PasteEditorPopover';
import '@/modules/chat/composer/editor/composerEditor.css';

// Controlled prop reconciliation must not be reported as another user edit.
const externalSync = Annotation.define<boolean>();

type Props = {
  value: string;
  scope: string;
  placeholder: string;
  autoFocus: boolean;
  layoutExpanded: boolean;
  mentionPaths: readonly string[];
  elementRef: RefObject<HTMLElement | null>;
  onChange(value: string, cursor: number): void;
  onCursorChange(cursor: number): void;
  onKeyDown(event: ComposerEditorKeyEvent): void;
  onPaste(event: ClipboardEvent<HTMLElement>): void;
  onExpandedChange(expanded: boolean): void;
};

/** ChatComposer delegates text, folded paste layout and fragment editing to this document editor. */
export const ComposerInputEditor = forwardRef<ComposerEditorHandle, Props>((props, ref) => {
  const { t } = useTranslation('chat');
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const latest = useRef({ ...props, t });
  const tags = useRef(new Map<string, HTMLButtonElement>());
  const mentions = useRef(new Compartment());
  // React needs the field's ranges to project the selected fragment into its floating editor.
  const [fragments, setFragments] = useState<ComposerPasteFragment[]>(() => readPasteDraft(props.scope, props.value));
  // At most one pasted fragment owns the floating editing surface.
  const [activeId, setActiveId] = useState<string | null>(null);
  const fieldRef = useRef<ReturnType<typeof createPasteField> | null>(null);
  useLayoutEffect(() => { latest.current = { ...props, t }; });
  useLayoutEffect(() => {
    if (!host.current) return;
    const field = createPasteField({
      labels: count => ({
        title: latest.current.t('input.paste.title'),
        count: latest.current.t('input.paste.count', { count }),
        edit: latest.current.t('input.paste.editLabel', { count }),
      }),
      open: id => {
        setActiveId(previous => previous === id ? null : id);
        viewRef.current?.focus();
      },
      mount: (id, button) => { tags.current.set(id, button); },
      unmount: (id, button) => {
        // CodeMirror may mount a replacement widget before destroying the old one.
        if (tags.current.get(id) === button) tags.current.delete(id);
      },
    });
    fieldRef.current = field;
    const scope = latest.current.scope;
    const inputElement = latest.current.elementRef;
    const tagElements = tags.current;
    let state = EditorState.create({ doc: latest.current.value, extensions: [field,
      EditorView.decorations.from(field, value => value.decorations), EditorView.atomicRanges.of(view => view.state.field(field).decorations),
      history(), invertedEffects.of(transaction => transaction.docChanged ? [restorePasteFragments.of(transaction.startState.field(field).fragments)] : []),
      keymap.of([...defaultKeymap, ...historyKeymap]), EditorView.lineWrapping,
      mentions.current.of(fileMentionDecorations(latest.current.mentionPaths)),
      EditorView.contentAttributes.of({ 'aria-placeholder': latest.current.placeholder, 'data-slot': 'composer-text-input' }),
      EditorView.updateListener.of(update => {
        const next = update.state.field(field).fragments;
        if (update.docChanged || next !== update.startState.field(field).fragments) {
          setFragments(next);
          writePasteDraft(latest.current.scope, update.state.doc.toString(), next);
          if (update.docChanged && !update.transactions.some(transaction => transaction.annotation(externalSync))) {
            latest.current.onChange(update.state.doc.toString(), update.state.selection.main.head);
            // Clearing a single line may not resize the editor. Apply the same focus rules as the observer.
            if (update.state.doc.length === 0) resize();
          }
        } else if (update.selectionSet) latest.current.onCursorChange(update.state.selection.main.head);
      }),
    ] });
    state = state.update({ effects: restorePasteFragments.of(readPasteDraft(latest.current.scope, latest.current.value)) }).state;
    const view = new EditorView({ parent: host.current, state });
    viewRef.current = view;
    inputElement.current = view.contentDOM;
    const layout = view.dom.closest<HTMLElement>('.composer-input-layout');
    const phoneLayout = window.matchMedia('(max-width: 767px)');
    const resize = () => {
      if (phoneLayout.matches && (view.hasFocus || latest.current.layoutExpanded && layout?.contains(document.activeElement))) {
        latest.current.onExpandedChange(true);
        return;
      }
      if (view.state.doc.length === 0) {
        latest.current.onExpandedChange(false);
        return;
      }
      if (view.state.doc.lines > 1) {
        latest.current.onExpandedChange(true);
        return;
      }
      const needsExtraLine = view.dom.getBoundingClientRect().height > 48;
      if (!latest.current.layoutExpanded || needsExtraLine) {
        latest.current.onExpandedChange(needsExtraLine);
        return;
      }
      // After the layout opens up, keep it open until the text fits back into the controls' one-line lane.
      const attachment = layout?.querySelector<HTMLElement>('[data-slot="composer-attachment-trigger"]');
      const trailing = layout?.querySelector<HTMLElement>('[data-slot="composer-input-trailing"]');
      const line = view.dom.querySelector('.cm-line');
      if (!layout || !attachment || !trailing || !line) return;
      const range = document.createRange();
      range.selectNodeContents(line);
      const style = getComputedStyle(layout);
      const hiddenModel = phoneLayout.matches ? trailing.querySelector<HTMLElement>('.composer-controls-menu[data-crowded="true"]') : null;
      const hiddenModelWidth = hiddenModel ? hiddenModel.offsetWidth + parseFloat(getComputedStyle(trailing).columnGap) : 0;
      const inlineWidth = layout.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight)
        - attachment.offsetWidth - (trailing.offsetWidth - hiddenModelWidth) - Number.parseFloat(style.columnGap) * 2;
      // Require a little slack before collapsing; font and control measurements shift during the layout animation.
      latest.current.onExpandedChange(range.getBoundingClientRect().width > inlineWidth - 24);
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
    let focusFrame = 0;
    const afterFocus = () => {
      cancelAnimationFrame(focusFrame);
      focusFrame = requestAnimationFrame(resize);
    };
    layout?.addEventListener('focusin', resize);
    layout?.addEventListener('focusout', afterFocus);
    phoneLayout.addEventListener('change', resize);
    observer?.observe(view.dom);
    if (latest.current.autoFocus) view.focus();
    resize();
    return () => {
      writePasteDraft(scope, view.state.doc.toString(), view.state.field(field).fragments);
      observer?.disconnect();
      cancelAnimationFrame(focusFrame);
      layout?.removeEventListener('focusin', resize);
      layout?.removeEventListener('focusout', afterFocus);
      phoneLayout.removeEventListener('change', resize);
      if (inputElement.current === view.contentDOM) inputElement.current = null;
      viewRef.current = null;
      fieldRef.current = null;
      view.destroy();
      tagElements.clear();
    };
  }, []);
  useLayoutEffect(() => { const view = viewRef.current; if (view) synchronizeEditorText(view, props.value, externalSync.of(true)); }, [props.value]);
  useLayoutEffect(() => { const view = viewRef.current; if (view) view.dispatch({ effects: mentions.current.reconfigure(fileMentionDecorations(props.mentionPaths)) }); }, [props.mentionPaths]);
  useLayoutEffect(() => { viewRef.current?.contentDOM.setAttribute('aria-placeholder', props.placeholder); }, [props.placeholder]);
  useLayoutEffect(() => { const view = viewRef.current, field = fieldRef.current; if (view && field) view.dispatch({ effects: restorePasteFragments.of(view.state.field(field).fragments) }); }, [t]);
  useLayoutEffect(() => { for (const [id, tag] of tags.current) tag.setAttribute('aria-expanded', String(id === activeId)); });
  useImperativeHandle(ref, () => ({
    focus: () => viewRef.current?.focus(), isFocused: () => viewRef.current?.hasFocus ?? false,
    getText: () => viewRef.current?.state.doc.toString() ?? '',
    getSelection: () => { const selection = viewRef.current?.state.selection.main; return { from: selection?.from ?? 0, to: selection?.to ?? 0, head: selection?.head ?? 0 }; },
    setSelection: (from, to = from) => { const view = viewRef.current; if (view) view.dispatch({ selection: { anchor: Math.max(0, Math.min(from, view.state.doc.length)), head: Math.max(0, Math.min(to, view.state.doc.length)) } }); },
    getBounds: () => viewRef.current?.dom.getBoundingClientRect() ?? new DOMRect(),
    getCompletionBoundary: position => { const view = viewRef.current, field = fieldRef.current; return view && field ? view.state.field(field).fragments.reduce((boundary, fragment) => fragment.from < position ? Math.max(boundary, Math.min(fragment.to, position)) : boundary, 0) : 0; },
  }), []);
  const closePopover = useCallback(() => { setActiveId(null); }, []);
  const restoreFocus = useCallback(() => { viewRef.current?.focus(); }, []);
  const getTrigger = useCallback(() => activeId ? tags.current.get(activeId) ?? null : null, [activeId]);
  const replaceText = useCallback((text: string) => {
    const view = viewRef.current, field = fieldRef.current;
    const fragment = view && field ? view.state.field(field).fragments.find(fragment => fragment.id === activeId) : null;
    if (!view || !fragment) return;
    view.dispatch({ changes: { from: fragment.from, to: fragment.to, insert: text }, effects: replacePasteFragment.of({ id: fragment.id, from: fragment.from, to: fragment.from + text.length }), annotations: Transaction.userEvent.of('input.type') });
  }, [activeId]);
  const active = fragments.find(fragment => fragment.id === activeId);
  return <>
    <div data-slot="prompt-input-editor" data-empty={props.value === ''} className="composer-editor"
      onKeyDownCapture={event => {
        props.onKeyDown(event);
        if (event.defaultPrevented) event.stopPropagation();
      }}
      onPasteCapture={event => {
        props.onPaste(event);
        if (event.defaultPrevented) event.stopPropagation();
      }}>
      <div ref={host} />
      {props.value === '' && <div data-slot="prompt-input-placeholder" aria-hidden="true" className="composer-editor__placeholder">{props.placeholder}</div>}
    </div>
    {active && <PasteEditorPopover text={props.value.slice(active.from, active.to)} getTrigger={getTrigger} onChange={replaceText} onClose={closePopover} onRestoreFocus={restoreFocus}
      onUndo={() => viewRef.current ? undo(viewRef.current) : false} onRedo={() => viewRef.current ? redo(viewRef.current) : false} />}
  </>;
});
ComposerInputEditor.displayName = 'ComposerInputEditor';
