import { EditorState, Transaction } from '@codemirror/state';
import { describe, expect, it } from 'vitest';

import { createPasteField, replacePasteFragment, restorePasteFragments } from '@/modules/chat/composer/editor/pasteField';
import { readPasteDraft, writePasteDraft } from '@/modules/chat/composer/editor/pasteDrafts';

const field = createPasteField({ labels: count => ({ title: 'Pasted text', count: `${count} characters`, edit: 'Edit' }), open() {}, mount() {}, unmount() {} });
const state = (text = '') => EditorState.create({ doc: text, extensions: [field] });
const pasted = (text: string) => state().update({ changes: { from: 0, insert: text }, annotations: Transaction.userEvent.of('input.paste') }).state;

describe('pasted fragment document state', () => {
  it('folds only paste events with more than 512 Unicode characters', () => {
    expect(pasted('x'.repeat(511) + '😀').field(field).fragments).toHaveLength(0);
    expect(pasted('x'.repeat(512) + '😀').field(field).fragments).toHaveLength(1);
    expect(state().update({ changes: { from: 0, insert: 'x'.repeat(513) }, annotations: Transaction.userEvent.of('input.type') }).state.field(field).fragments).toHaveLength(0);
  });
  it('preserves indentation and maps adjacent typing without absorbing it into a paste', () => {
    const python = '    if ready:\n\t\trun()  \n\n'.repeat(30);
    const initial = pasted(python);
    const fragment = initial.field(field).fragments[0];
    const typed = initial.update({ changes: { from: python.length, insert: ' extra' } }).state;
    expect(typed.doc.toString()).toBe(python + ' extra');
    expect(typed.field(field).fragments).toEqual([fragment]);
    const prefix = typed.update({ changes: { from: 0, insert: 'prefix ' } }).state;
    expect(prefix.field(field).fragments[0]).toEqual({ ...fragment, from: 7, to: python.length + 7 });
  });
  it('bubble editing preserves the same identity even when replacing the full fragment', () => {
    const initial = pasted('a'.repeat(513));
    const fragment = initial.field(field).fragments[0];
    const edited = initial.update({ changes: { from: fragment.from, to: fragment.to, insert: '    edited\n\t\tvalue  ' }, effects: replacePasteFragment.of({ id: fragment.id, from: 0, to: 20 }) }).state;
    expect(edited.doc.toString()).toBe('    edited\n\t\tvalue  ');
    expect(edited.field(field).fragments[0].id).toBe(fragment.id);
  });
  it('draft restoration requires matching full text and remains scoped to its conversation', () => {
    localStorage.clear();
    const initial = pasted('a'.repeat(513));
    const fragments = initial.field(field).fragments;
    writePasteDraft('session-a', initial.doc.toString(), fragments);
    expect(readPasteDraft('session-a', initial.doc.toString())).toEqual(fragments);
    expect(readPasteDraft('session-b', initial.doc.toString())).toEqual([]);
    expect(readPasteDraft('session-a', 'changed')).toEqual([]);
    const restored = state(initial.doc.toString()).update({ effects: restorePasteFragments.of(fragments) }).state;
    expect(restored.field(field).fragments).toEqual(fragments);
  });
});
