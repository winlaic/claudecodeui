import type { ComposerPasteFragment } from '@/shared/types';

const STORAGE_KEY = 'composer-paste-drafts';
const MAX_SCOPES = 100;

/** Editor hydration restores local folding only when the authoritative draft text still matches. */
export function readPasteDraft(scope: string, text: string): ComposerPasteFragment[] {
  try {
    const snapshot = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')[scope];
    if (snapshot?.text !== text || !Array.isArray(snapshot.fragments)) return [];
    return snapshot.fragments.filter((fragment: ComposerPasteFragment) => typeof fragment.id === 'string'
      && Number.isInteger(fragment.from) && Number.isInteger(fragment.to)
      && fragment.from >= 0 && fragment.to > fragment.from && fragment.to <= text.length);
  } catch { return []; }
}

/** Editor transactions persist fragment provenance independently of server-owned draft text and queues. */
export function writePasteDraft(scope: string, text: string, fragments: readonly ComposerPasteFragment[]): void {
  if (!scope) return;
  try {
    const snapshots = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    if (!fragments.length && !snapshots[scope]) return;
    delete snapshots[scope];
    if (fragments.length) snapshots[scope] = { text, fragments };
    for (const key of Object.keys(snapshots).slice(0, -MAX_SCOPES)) delete snapshots[key];
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshots));
  } catch { /* Draft text remains in the existing server/mirror store if browser storage is full. */ }
}
