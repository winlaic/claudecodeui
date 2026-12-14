import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, WidgetType } from '@codemirror/view';
import type { DecorationSet } from '@codemirror/view';
import type { ChangeDesc } from '@codemirror/state';

import type { ComposerPasteFragment } from '@/shared/types';
import { countTextCharacters, createClientMessageId } from '@/shared/utils';

const COLLAPSE_THRESHOLD = 512;
/** Editor hydration and history restore the provenance of folded fragments without altering their text. */
export const restorePasteFragments = StateEffect.define<ComposerPasteFragment[]>();
/** Bubble edits replace one fragment while preserving its stable identity across a full-range replacement. */
export const replacePasteFragment = StateEffect.define<ComposerPasteFragment>();

type PasteState = { fragments: ComposerPasteFragment[]; decorations: DecorationSet };
type PasteLabels = { title: string; count: string; edit: string };
type PasteFieldOptions = {
  labels(count: number): PasteLabels;
  open(id: string): void;
  mount(id: string, button: HTMLButtonElement): void;
  unmount(id: string, button: HTMLButtonElement): void;
};

class PasteWidget extends WidgetType {
  constructor(private fragment: ComposerPasteFragment, private count: number, private labels: PasteLabels, private options: PasteFieldOptions) { super(); }
  eq(other: PasteWidget): boolean { return this.fragment.id === other.fragment.id && this.count === other.count && this.labels.count === other.labels.count && this.labels.title === other.labels.title; }
  toDOM(): HTMLElement {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'composer-paste-tag';
    button.dataset.pasteId = this.fragment.id;
    button.setAttribute('aria-label', this.labels.edit);
    button.setAttribute('aria-haspopup', 'dialog'); button.setAttribute('aria-expanded', 'false');
    // Widgets use native DOM so their layout is present in the same CodeMirror commit as the replacement.
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 24 24'); icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>';
    const title = document.createElement('span'); title.textContent = this.labels.title;
    const count = document.createElement('span'); count.className = 'composer-paste-tag__count'; count.textContent = this.labels.count;
    button.append(icon, title, count);
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', () => this.options.open(this.fragment.id));
    this.options.mount(this.fragment.id, button);
    return button;
  }
  destroy(dom: HTMLElement): void { this.options.unmount(this.fragment.id, dom as HTMLButtonElement); }
  ignoreEvent(): boolean { return true; }
}

function mapFragments(fragments: ComposerPasteFragment[], changes: ChangeDesc): ComposerPasteFragment[] {
  return fragments.map(fragment => ({ ...fragment, from: changes.mapPos(fragment.from, 1), to: changes.mapPos(fragment.to, -1) }))
    .filter(fragment => fragment.from < fragment.to);
}

/** ComposerInputEditor owns one field per editor; pasted text is folded only when its initial size exceeds 512 characters. */
export function createPasteField(options: PasteFieldOptions) {
  return StateField.define<PasteState>({
    create: () => ({ fragments: [], decorations: Decoration.none }),
    update(previous, transaction) {
      if (!transaction.docChanged && !transaction.effects.some(effect => effect.is(restorePasteFragments) || effect.is(replacePasteFragment))) return previous;
      let fragments = mapFragments(previous.fragments, transaction.changes);
      if (transaction.isUserEvent('input.paste')) transaction.changes.iterChanges((_fromA, _toA, from, to, inserted) => {
        if (countTextCharacters(inserted.toString()) > COLLAPSE_THRESHOLD) fragments.push({ id: createClientMessageId(), from, to });
      });
      for (const effect of transaction.effects) {
        if (effect.is(restorePasteFragments)) fragments = effect.value;
        if (effect.is(replacePasteFragment)) {
          fragments = fragments.filter(fragment => fragment.id !== effect.value.id);
          if (effect.value.from < effect.value.to) fragments.push(effect.value);
        }
      }
      fragments = fragments.filter(fragment => fragment.from >= 0 && fragment.to <= transaction.state.doc.length).sort((first, second) => first.from - second.from);
      const decorations = Decoration.set(fragments.map(fragment => {
        const count = countTextCharacters(transaction.state.doc.sliceString(fragment.from, fragment.to));
        return Decoration.replace({ widget: new PasteWidget(fragment, count, options.labels(count), options) }).range(fragment.from, fragment.to);
      }), true);
      return { fragments, decorations };
    },
  });
}
