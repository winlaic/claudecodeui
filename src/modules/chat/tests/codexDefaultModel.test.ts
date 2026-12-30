import assert from 'node:assert/strict';

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import { resetUserPreferences, writeUserPreference } from '@/shared/userSettings';
import { api } from '@/shared/api';
import type { ProviderModelsDefinition } from '@/shared/types';

/**
 * The Codex CLI that CloudCLI bundles has no metadata for gpt-5.4, so the
 * server catalog no longer lists GPT-5.4, and any model the CLI does not know
 * runs on its fallback metadata. These tests pin the client half: a Codex
 * user's composer lands on the catalog default, both in a new browser and in
 * one that remembered GPT-5.4.
 */

const CODEX_CATALOG: ProviderModelsDefinition = {
  OPTIONS: [
    { value: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' },
    { value: 'gpt-5.6-sol', label: 'GPT-5.6 Sol' },
    { value: 'gpt-5.5', label: 'GPT-5.5' },
  ],
  DEFAULT: 'gpt-5.6-sol',
};

// What GET /api/providers/codex/models answers with; null keeps the catalog
// unloaded, which is the window the composer's pre-catalog fallback covers.
let codexCatalog: ProviderModelsDefinition | null = null;

const okJson = (data: unknown) => Promise.resolve({
  ok: true,
  json: async () => data,
});

vi.mock('@/shared/api', () => ({
  api: {
    user: {
      preferences: () => okJson({ success: true, preferences: {} }),
      savePreferences: () => okJson({ success: true, preferences: {} }),
    },
    providers: {
      models: (provider: string) => okJson({
        success: true,
        data: provider === 'codex' && codexCatalog ? { models: codexCatalog } : null,
      }),
      capabilities: () => okJson({ success: true, data: null }),
      sessionActiveModel: () => okJson({ success: true, data: null }),
      setSessionActiveModel: () => okJson({ success: true, data: null }),
      setSessionActiveEffort: () => okJson({ success: true, data: null }),
    },
  },
}));

const renderCodexProviderState = async () => {
  // The provider follows the user through the preference store, while the
  // per-provider model is per-browser localStorage.
  writeUserPreference('selectedProvider', 'codex');
  const { useChatProviderState } = await import(
    '@/modules/chat/hooks/useChatProviderState'
  );
  return renderHook(() =>
    useChatProviderState({ selectedSession: null, selectedProject: null }),
  );
};

beforeEach(() => {
  localStorage.clear();
  resetUserPreferences();
  codexCatalog = null;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetModules();
});

test('an open chat refreshes models on a timer and on focus, then cleans up polling', async () => {
  vi.useFakeTimers();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const reads = vi.spyOn(api.providers, 'models');
  codexCatalog = CODEX_CATALOG;
  const { result, unmount } = await renderCodexProviderState();
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  assert.equal(result.current.providerModelCatalog.codex?.DEFAULT, CODEX_CATALOG.DEFAULT);
  codexCatalog = { OPTIONS: [{ value: 'gpt-6.3-astra', label: 'GPT-6.3 Astra' }], DEFAULT: 'gpt-6.3-astra' };
  await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000); });
  assert.equal(result.current.providerModelCatalog.codex?.DEFAULT, 'gpt-6.3-astra');
  codexCatalog = CODEX_CATALOG;
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  assert.equal(result.current.providerModelCatalog.codex?.DEFAULT, CODEX_CATALOG.DEFAULT);
  await act(async () => { await result.current.refreshProviderModels(); });
  assert.ok(reads.mock.calls.some(([provider, refresh]) => provider === 'codex' && refresh === true));
  unmount();
  const readsBeforeCleanup = reads.mock.calls.length;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    window.dispatchEvent(new Event('focus'));
  });
  assert.equal(reads.mock.calls.length, readsBeforeCleanup);
});

test('a new browser starts Codex chats on the catalog default before the catalog loads', async () => {
  const { useChatProviderState } = await import('@/modules/chat/hooks/useChatProviderState');
  const { result } = renderHook(() => useChatProviderState({ selectedSession: null, selectedProject: null }));

  await waitFor(() => {
    assert.equal(result.current.provider, 'codex');
  });
  assert.equal(result.current.currentProviderModel, 'gpt-5.6-sol');
});

test('a browser that remembered GPT-5.4 moves to the catalog default once the catalog loads', async () => {
  localStorage.setItem('codex-model', 'gpt-5.4');
  codexCatalog = CODEX_CATALOG;

  const { result } = await renderCodexProviderState();

  await waitFor(() => {
    assert.equal(result.current.providerModelCatalog.codex?.DEFAULT, 'gpt-5.6-sol');
    assert.equal(result.current.currentProviderModel, 'gpt-5.6-sol');
  });
  assert.equal(localStorage.getItem('codex-model'), 'gpt-5.6-sol');
});
