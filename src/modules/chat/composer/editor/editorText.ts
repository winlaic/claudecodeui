import type { Annotation } from '@codemirror/state';
import { Transaction } from '@codemirror/state';
import { Decoration, MatchDecorator, ViewPlugin } from '@codemirror/view';
import type { EditorView } from '@codemirror/view';

import { escapeRegExp } from '@/modules/chat/utils/chatFormatting';

/** Controlled updates replace only the changed interval, preserving folded fragments in unchanged text. */
export function synchronizeEditorText(view: EditorView, next: string, annotation: Annotation<unknown>): void {
  const previous = view.state.doc.toString();
  if (previous === next) return;
  let from = 0, oldEnd = previous.length, newEnd = next.length;
  while (from < oldEnd && from < newEnd && previous[from] === next[from]) from++;
  while (oldEnd > from && newEnd > from && previous[oldEnd - 1] === next[newEnd - 1]) { oldEnd--; newEnd--; }
  view.dispatch({ changes: { from, to: oldEnd, insert: next.slice(from, newEnd) }, annotations: [annotation, Transaction.userEvent.of('input.complete')] });
}

/** Selected file mentions use CodeMirror marks instead of a second textarea-sized highlight layer. */
export function fileMentionDecorations(paths: readonly string[]) {
  if (!paths.length) return [];
  const matcher = new MatchDecorator({ regexp: new RegExp(paths.map(escapeRegExp).join('|'), 'g'), decoration: Decoration.mark({ class: 'composer-file-mention' }) });
  return ViewPlugin.define(view => ({ decorations: matcher.createDeco(view), update(update) { this.decorations = matcher.updateDeco(update, this.decorations); } }), { decorations: plugin => plugin.decorations });
}
