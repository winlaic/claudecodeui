import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import { Button, Dialog, DialogContent, DialogTitle } from '@/shared/ui';
import type { NormalizedMessage, SessionSearchPage } from '@/shared/types';

/** Expanded native tools search messages or projected tool output and read the exact matching turn on demand. */
export function NativeSessionSearch({ sessionId }: { sessionId: string }) {
  const { t } = useTranslation('chat');
  // Query and scope are unsent search form inputs.
  const [query, setQuery] = useState('');
  // Retain this unsent form or view choice independently of conversation history.
  const [scope, setScope] = useState<'messages' | 'all'>('messages');
  // Results retain their native identities and the revision that makes them valid.
  const [result, setResult] = useState<SessionSearchPage | null>(null);
  // Exact turn hydration is a transient preview, separate from the conversation store.
  const [preview, setPreview] = useState<NormalizedMessage[] | null>(null);
  // Track the in-flight request so duplicate actions can be disabled.
  const [busy, setBusy] = useState(false);
  // Retain this operation’s failure separately from its recorded result.
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null); const revision = useRef(0);
  useEffect(() => () => { revision.current++; controller.current?.abort(); }, []);
  const search = async (more = false) => {
    controller.current?.abort(); const abort = new AbortController(); controller.current = abort; const epoch = ++revision.current;
    setBusy(true); setError(null);
    try {
      const { data } = await readApiJson<{ data: SessionSearchPage }>(await api.sessionSearch.find(sessionId, { query, scope, cursor: more ? result?.cursor : undefined }, { signal: abort.signal }));
      if (epoch === revision.current) setResult(more && result ? { ...data, matches: [...result.matches, ...data.matches] } : data);
    } catch (error) { if (epoch === revision.current && !abort.signal.aborted) setError(error instanceof Error ? error.message : String(error)); }
    finally { if (epoch === revision.current) setBusy(false); }
  };
  const openTurn = async (turnId: string) => {
    if (!result) return; setError(null);
    try { const { data } = await readApiJson<{ data: { messages: NormalizedMessage[] } }>(await api.sessionSearch.readTurn(sessionId, { turnId, historyVersion: result.historyVersion })); setPreview(data.messages); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
  };
  return <div className="mt-3 space-y-2">
    <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void search(); }}>
      <input aria-label={t('nativeSearch.query')} value={query} onChange={(event) => { controller.current?.abort(); revision.current++; setBusy(false); setQuery(event.target.value); setResult(null); }} className="min-w-0 flex-1 rounded border bg-background p-2" />
      <select aria-label={t('nativeSearch.scope')} value={scope} onChange={(event) => { controller.current?.abort(); revision.current++; setBusy(false); setScope(event.target.value as 'messages' | 'all'); setResult(null); }} className="rounded border bg-background p-1"><option value="messages">{t('nativeSearch.messages')}</option><option value="all">{t('nativeSearch.all')}</option></select>
      <Button size="sm" type="submit" disabled={busy || !query.trim()}>{t('nativeSearch.search')}</Button>
      {busy && <Button variant="outline" size="sm" onClick={() => controller.current?.abort()}>{t('historyOperation.cancel')}</Button>}
    </form>
    {result?.matches.map((match, index) => <button key={`${match.itemId}-${index}`} className="block w-full rounded bg-muted p-2 text-left" onClick={() => void openTurn(match.turnId)}>{match.snippet}</button>)}
    {result?.cursor && <Button size="sm" variant="outline" disabled={busy} onClick={() => void search(true)}>{t('nativeSearch.more')}</Button>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {preview && <Dialog open onOpenChange={(open) => { if (!open) setPreview(null); }}><DialogContent className="max-h-[80vh] max-w-3xl overflow-auto"><DialogTitle>{t('nativeSearch.turn')}</DialogTitle>{preview.map((message) => <div key={message.id} className="my-2 rounded border p-2"><p className="text-xs text-muted-foreground">{message.role ?? message.toolName ?? message.kind}</p><pre className="whitespace-pre-wrap text-sm">{message.displayText ?? message.content ?? message.summary ?? (message.toolInput ? JSON.stringify(message.toolInput, null, 2) : '')}</pre></div>)}</DialogContent></Dialog>}
  </div>;
}
