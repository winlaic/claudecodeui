import { useSyncExternalStore } from 'react';

// Only explicit choices survive chat unmounts. Reloading this tab restores the automatic defaults.
const visibility = new Map<string, boolean>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** A session controls its stack. Individual disclosures also belong to the native thread and message. */
export function useQuestionVisibility(sessionId: string | null, threadId?: string, messageId?: string) {
  const key = JSON.stringify([sessionId, threadId, messageId]);
  const visible = useSyncExternalStore(subscribe, () => visibility.get(key));
  const setVisible = (next: boolean) => {
    visibility.set(key, next);
    for (const listener of listeners) listener();
  };
  return [visible, setVisible] as const;
}

/** Reset the tab's temporary choices without changing stored answers or dismissed cards. */
export function clearQuestionVisibility() {
  visibility.clear();
  for (const listener of listeners) listener();
}
