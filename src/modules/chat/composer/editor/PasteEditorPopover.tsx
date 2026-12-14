import type { CSSProperties } from 'react';
import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { FileText, X } from 'lucide-react';
import { Annotation, EditorState, Transaction } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';

import { useComposerMenuAnchor } from '@/modules/chat/hooks/useComposerMenuAnchor';
import { countTextCharacters } from '@/shared/utils';

const synchronize = Annotation.define<boolean>();
type Props = { text: string; getTrigger: () => HTMLButtonElement | null; onChange(text: string): void; onClose(): void; onRestoreFocus(): void; onUndo(): boolean; onRedo(): boolean };

/** ComposerInputEditor uses this floating fragment view; its document and history remain owned by the main input. */
export function PasteEditorPopover(props: Props) {
  const { t } = useTranslation('chat');
  const { menuRef, anchor } = useComposerMenuAnchor(true, props.onClose, 560, { getTrigger: props.getTrigger, restoreFocus: props.onRestoreFocus });
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const latest = useRef(props);
  useLayoutEffect(() => { latest.current = props; });
  const positioned = anchor !== null;
  useLayoutEffect(() => {
    if (!host.current) return;
    const view = new EditorView({ parent: host.current, state: EditorState.create({ doc: latest.current.text, extensions: [lineNumbers(), EditorView.lineWrapping,
      EditorView.contentAttributes.of({ 'aria-label': t('input.paste.editorLabel') }),
      keymap.of([{ key: 'Mod-z', run: () => latest.current.onUndo(), preventDefault: true }, { key: 'Mod-Shift-z', run: () => latest.current.onRedo(), preventDefault: true },
        { key: 'Mod-y', run: () => latest.current.onRedo(), preventDefault: true }, indentWithTab, ...defaultKeymap]),
      EditorView.updateListener.of(update => { if (update.docChanged && !update.transactions.some(transaction => transaction.annotation(synchronize))) latest.current.onChange(update.state.doc.toString()); }),
    ] }) });
    editor.current = view; view.focus();
    return () => { editor.current = null; view.destroy(); };
  }, [positioned, t]);
  useLayoutEffect(() => {
    const view = editor.current;
    if (view && view.state.doc.toString() !== props.text) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: props.text }, annotations: [synchronize.of(true), Transaction.addToHistory.of(false)] });
  }, [props.text]);
  if (!anchor) return null;
  return createPortal(<div ref={menuRef} role="dialog" aria-label={t('input.paste.editTitle')} className="composer-paste-popover"
    style={{ right: anchor.right, bottom: anchor.bottom, width: anchor.maxWidth, maxWidth: anchor.maxWidth, maxHeight: anchor.maxHeight, '--paste-editor-height': `${Math.max(0, Math.min(320, anchor.maxHeight - 80))}px` } as CSSProperties}>
    <header className="composer-paste-popover__header"><span className="composer-paste-popover__icon"><FileText /></span><div><strong>{t('input.paste.title')}</strong><span>{t('input.paste.count', { count: countTextCharacters(props.text) })}</span></div>
      <button type="button" onClick={() => { props.onClose(); props.onRestoreFocus(); }} aria-label={t('input.paste.close')}><X /></button></header>
    <div ref={host} className="composer-paste-popover__editor" />
    <footer><span>{t('input.paste.saved')}</span><span><kbd>Esc</kbd> {t('input.paste.close')}</span></footer>
  </div>, document.body);
}
