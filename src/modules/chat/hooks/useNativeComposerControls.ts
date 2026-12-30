import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { api, readApiJson } from '@/shared/api';
import type { LLMProvider, NativeComposerControls, ProviderSessionSettings, SessionMetadataSnapshot } from '@/shared/types';

/** ChatInterface integrates native settings and compaction with the existing composer, scoped to its current conversation. */
export function useNativeComposerControls({ provider, sessionId, draftScope, snapshot, metadataError, onRefresh, isRunning = false, turnId }: {
  provider: LLMProvider;
  sessionId: string | null;
  draftScope: string;
  snapshot: SessionMetadataSnapshot | null;
  metadataError?: string | null;
  onRefresh: () => Promise<void>;
  /** Only a running turn owns frozen settings; idle conversations use the saved settings. */
  isRunning?: boolean;
  turnId?: string | null;
}): { controls: NativeComposerControls | undefined; startupSettings: ProviderSessionSettings | undefined } {
  const scope = sessionId ?? draftScope;
  // A new conversation retains only explicitly chosen settings until its first native thread is created.
  const [draft, setDraft] = useState<{ scope: string; settings: ProviderSessionSettings } | null>(null);
  // Per-conversation write state survives navigation while a native request is still awaiting its receipt.
  const [operations, setOperations] = useState<Record<string, { pending: boolean; error?: string }>>({});
  const currentScope = useRef(scope);
  const pendingScopes = useRef(new Set<string>());
  useLayoutEffect(() => { currentScope.current = scope; }, [scope]);

  const perform = useCallback(async (action: () => Promise<void>) => {
    if (currentScope.current !== scope || pendingScopes.current.has(scope)) return;
    pendingScopes.current.add(scope);
    setOperations((previous) => ({ ...previous, [scope]: { pending: true } }));
    try {
      await action();
      if (currentScope.current === scope) {
        await onRefresh();
      }
      setOperations((previous) => ({ ...previous, [scope]: { pending: false } }));
    } catch (error) {
      setOperations((previous) => ({ ...previous, [scope]: { pending: false, error: error instanceof Error ? error.message : String(error) } }));
    } finally {
      pendingScopes.current.delete(scope);
    }
  }, [onRefresh, scope]);

  const updateSettings = useCallback((settings: ProviderSessionSettings) => {
    if (currentScope.current !== scope) return;
    if (!sessionId) {
      setDraft((previous) => ({ scope, settings: { ...(previous?.scope === scope ? previous.settings : {}), ...settings } }));
    } else if (snapshot?.capabilities.metadata.available) {
      void perform(async () => { await readApiJson(await api.sessionMetadata.updateSettings(sessionId, settings)); });
    }
  }, [perform, scope, sessionId, snapshot?.capabilities.metadata.available]);

  const operation = operations[scope];
  const dismissError = useCallback(() => setOperations((previous) => previous[scope]?.error
    ? { ...previous, [scope]: { ...previous[scope], error: undefined } } : previous), [scope]);
  const pending = Boolean(operation?.pending);
  const startupSettings = !sessionId && draft?.scope === scope ? draft.settings : undefined;
  const supported = snapshot?.capabilities.metadata.supported ?? provider === 'codex';
  if (!supported) return { controls: undefined, startupSettings: undefined };

  const lastTurn = snapshot?.native?.lastTurn;
  // A status event can precede the metadata refresh for a new turn.
  const runningSettings = sessionId && isRunning && lastTurn && (!turnId || lastTurn.id === turnId)
    ? lastTurn.settings : undefined;
  return {
    startupSettings,
    controls: {
      settings: sessionId ? snapshot?.native?.settings ?? {} : { mode: 'default', ...startupSettings },
      runningSettings,
      settingsDisabled: pending || Boolean(sessionId && !snapshot?.capabilities.metadata.available),
      settingsStatus: !sessionId ? 'ready' : metadataError ? 'error' : !snapshot ? 'loading' : snapshot.native?.settings.mode ? 'ready' : 'unavailable',
      settingsReadError: sessionId ? metadataError ?? undefined : undefined,
      onSelectApprovalPolicy: (approvalPolicy) => updateSettings({ approvalPolicy }),
      // The reviewer is a preference even when the policy currently suppresses requests.
      onSelectApprovalsReviewer: (approvalsReviewer) => updateSettings({ approvalsReviewer }),
      onSelectMode: (mode) => updateSettings({ mode }),
      onSelectServiceTier: (serviceTier) => updateSettings({ serviceTier }),
      canCompact: !pending && Boolean(sessionId && snapshot?.capabilities.nativeRuns.available),
      onCompact: () => {
        if (!sessionId || !snapshot?.capabilities.nativeRuns.available) return;
        void perform(async () => {
          await readApiJson(await api.sessionRuns.start(sessionId, {
            operationId: crypto.randomUUID(), historyVersion: snapshot.historyVersion ?? 0, request: { kind: 'compact' },
          }));
        });
      },
      error: operation?.error,
      onDismissError: dismissError,
    },
  };
}
