import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import '@/modules/i18n';
import ComposerModelMenu from '@/modules/chat/composer/ComposerModelMenu';
import ComposerConversationModeMenu from '@/modules/chat/composer/ComposerConversationModeMenu';
import { useNativeComposerControls } from '@/modules/chat/hooks/useNativeComposerControls';
import { useSessionMetadata } from '@/modules/chat/hooks/useSessionMetadata';
import { api } from '@/shared/api';
import type { NativeComposerControls, ProviderSessionSettings, SessionMetadataSnapshot } from '@/shared/types';

afterEach(() => vi.restoreAllMocks());
const response = (data: unknown, status = 200) => new Response(JSON.stringify({ success: status === 200, data, error: status === 200 ? undefined : { message: 'Native settings rejected' } }), { status });
const snapshot = (settings: ProviderSessionSettings = {}): SessionMetadataSnapshot => ({
  historyVersion: 7,
  native: { settings, settingsKnown: true, title: null, archived: false, historyMode: 'paginated' },
  titleSource: 'native', nativeArchiveSynced: true,
  capabilities: Object.fromEntries(['metadata', 'history', 'titles', 'queue', 'activities', 'nativeRuns', 'migration', 'search'].map((name) => [name, { supported: true, available: true }])) as SessionMetadataSnapshot['capabilities'],
});

it('native composer settings write only the selected field and hydrate from native snapshots', async () => {
  const update = vi.spyOn(api.sessionMetadata, 'updateSettings').mockResolvedValue(response({}));
  const onRefresh = vi.fn().mockResolvedValue(undefined);
  const settings: ProviderSessionSettings = { model: 'test-model', effort: 'high', permissions: ':workspace', serviceTier: 'priority', mode: 'default', approvalPolicy: 'on-request' };
  const hook = renderHook(({ metadata }) => useNativeComposerControls({ provider: 'codex', sessionId: 'session-a', draftScope: 'draft', snapshot: metadata, onRefresh }), { initialProps: { metadata: snapshot(settings) } });
  await act(async () => hook.result.current.controls!.onSelectApprovalPolicy('untrusted'));
  expect(update).toHaveBeenCalledWith('session-a', { approvalPolicy: 'untrusted' });
  expect(onRefresh).toHaveBeenCalledOnce();
  hook.rerender({ metadata: snapshot({ ...settings, approvalPolicy: 'untrusted' }) });
  expect(hook.result.current.controls!.settings).toEqual({ ...settings, approvalPolicy: 'untrusted' });
  await act(async () => hook.result.current.controls!.onSelectMode('plan'));
  expect(update).toHaveBeenLastCalledWith('session-a', { mode: 'plan' });
  await act(async () => hook.result.current.controls!.onSelectServiceTier(null));
  expect(update).toHaveBeenLastCalledWith('session-a', { serviceTier: null });
  expect(hook.result.current.startupSettings).toBeUndefined();
});

it('a rejected native setting keeps the effective selection and exposes its error', async () => {
  vi.spyOn(api.sessionMetadata, 'updateSettings').mockResolvedValue(response({}, 409));
  const hook = renderHook(() => useNativeComposerControls({ provider: 'codex', sessionId: 'session-a', draftScope: 'draft', snapshot: snapshot({ mode: 'default' }), onRefresh: vi.fn() }));
  await act(async () => hook.result.current.controls!.onSelectMode('plan'));
  expect(hook.result.current.controls!.settings.mode).toBe('default');
  expect(hook.result.current.controls!.error).toContain('Native settings rejected');
  expect(hook.result.current.controls!.settingsDisabled).toBe(false);
});

it('new conversation choices are startup settings, scoped to that draft and never written to another session', () => {
  const update = vi.spyOn(api.sessionMetadata, 'updateSettings');
  const hook = renderHook(({ draftScope, sessionId }: { draftScope: string; sessionId: string | null }) => useNativeComposerControls({ provider: 'codex', sessionId, draftScope, snapshot: null, onRefresh: vi.fn() }), { initialProps: { draftScope: 'new-1', sessionId: null as string | null } });
  act(() => { hook.result.current.controls!.onSelectMode('plan'); hook.result.current.controls!.onSelectApprovalPolicy('untrusted'); });
  expect(hook.result.current.startupSettings).toEqual({ mode: 'plan', approvalPolicy: 'untrusted' });
  expect(update).not.toHaveBeenCalled();
  hook.rerender({ draftScope: 'new-2', sessionId: null });
  expect(hook.result.current.startupSettings).toBeUndefined();
  expect(hook.result.current.controls!.settings.mode).toBe('default');
  hook.rerender({ draftScope: 'new-1', sessionId: 'session-a' });
  expect(hook.result.current.startupSettings).toBeUndefined();
  expect(hook.result.current.controls!.settings.mode).toBeUndefined();
});

it('compaction uses the current history revision and cannot be submitted twice while its receipt is pending', async () => {
  let resolve!: (response: Response) => void;
  const start = vi.spyOn(api.sessionRuns, 'start').mockImplementation(() => new Promise((done) => { resolve = done; }));
  const hook = renderHook(({ sessionId }) => useNativeComposerControls({ provider: 'codex', sessionId, draftScope: 'draft', snapshot: snapshot(), onRefresh: vi.fn().mockResolvedValue(undefined) }), { initialProps: { sessionId: 'session-a' } });
  act(() => { hook.result.current.controls!.onCompact(); hook.result.current.controls!.onCompact(); });
  expect(start).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledWith('session-a', { operationId: expect.any(String), historyVersion: 7, request: { kind: 'compact' } });
  expect(hook.result.current.controls!.canCompact).toBe(false);
  hook.rerender({ sessionId: 'session-b' });
  await act(async () => resolve(response({})));
  expect(hook.result.current.controls!.canCompact).toBe(true);
  expect(hook.result.current.controls!.error).toBeUndefined();
});

it('unknown native settings are preserved and providers without this capability have no extra controls', () => {
  const hook = renderHook(() => useNativeComposerControls({ provider: 'codex', sessionId: 'session-a', draftScope: 'draft', snapshot: snapshot(), onRefresh: vi.fn() }));
  expect(hook.result.current.controls!.settings).toEqual({});
  expect(hook.result.current.controls!.settingsStatus).toBe('unavailable');
  const unsupported = renderHook(() => useNativeComposerControls({ provider: 'claude', sessionId: null, draftScope: 'draft', snapshot: null, onRefresh: vi.fn() }));
  expect(unsupported.result.current.controls).toBeUndefined();
});

it('existing conversations distinguish loading, read errors and effective native modes', () => {
  const hook = renderHook(({ metadata, error }: { metadata: SessionMetadataSnapshot | null; error: string | null }) =>
    useNativeComposerControls({ provider: 'codex', sessionId: 'session-a', draftScope: 'draft', snapshot: metadata, metadataError: error, onRefresh: vi.fn() }),
  { initialProps: { metadata: null as SessionMetadataSnapshot | null, error: null as string | null } });
  expect(hook.result.current.controls!.settingsStatus).toBe('loading');
  hook.rerender({ metadata: null, error: 'Native resume failed' });
  expect(hook.result.current.controls!.settingsStatus).toBe('error');
  expect(hook.result.current.controls!.settingsReadError).toBe('Native resume failed');
  hook.rerender({ metadata: snapshot({ mode: 'plan' }), error: null });
  expect(hook.result.current.controls!.settingsStatus).toBe('ready');
  expect(hook.result.current.controls!.settings.mode).toBe('plan');
  expect(hook.result.current.controls!.settingsReadError).toBeUndefined();
});

it('metadata read failures stay with their conversation and a refresh recovers the native snapshot', async () => {
  vi.spyOn(api.sessionMetadata, 'read').mockResolvedValueOnce(response({}, 503)).mockImplementation(async () => response(snapshot({ mode: 'plan' })));
  const subscribe = vi.fn(() => () => {});
  const hook = renderHook(({ sessionId }) => useSessionMetadata(sessionId, subscribe), { initialProps: { sessionId: 'session-a' } });
  await waitFor(() => expect(hook.result.current.error).toBe('Native settings rejected'));
  hook.rerender({ sessionId: 'session-b' });
  expect(hook.result.current.error).toBeNull();
  expect(hook.result.current.data).toBeNull();
  await waitFor(() => expect(hook.result.current.data?.native?.settings.mode).toBe('plan'));
  await act(() => hook.result.current.refresh());
  expect(hook.result.current.error).toBeNull();
});

const controls = (settings: ProviderSessionSettings): NativeComposerControls => ({ settings, settingsDisabled: false, onSelectApprovalPolicy: vi.fn(), onSelectMode: vi.fn(), onSelectServiceTier: vi.fn(), canCompact: true, onCompact: vi.fn() });

it('the existing model menu exposes approval policy alongside reasoning and retains its model picker', () => {
  const native = controls({ approvalPolicy: 'on-request' });
  const onSelectEffort = vi.fn(); const onSelectModel = vi.fn();
  render(<ComposerModelMenu model="test-model" modelOptions={[{ value: 'test-model', label: 'Test model' }]} effort="high" effortOptions={[{ value: 'high' }]} onSelectModel={onSelectModel} onSelectEffort={onSelectEffort} modelsLoading={false} nativeControls={native} />);
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'Select model, approval policy and reasoning effort' }));
  open();
  expect(screen.getByRole('menuitemradio', { name: /On request/ }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(screen.getByRole('menuitemradio', { name: /Untrusted actions/ }));
  expect(native.onSelectApprovalPolicy).toHaveBeenCalledWith('untrusted');
  expect(onSelectModel).not.toHaveBeenCalled(); expect(onSelectEffort).not.toHaveBeenCalled();
  open(); fireEvent.click(screen.getByRole('menuitemradio', { name: 'high' }));
  expect(onSelectEffort).toHaveBeenCalledWith('high');
  open(); fireEvent.click(screen.getByRole('menuitem', { name: 'Test model' }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Test model' }));
  expect(onSelectModel).toHaveBeenCalledWith('test-model');
  open(); fireEvent.click(screen.getByRole('menuitemradio', { name: /^Priority/ }));
  expect(native.onSelectServiceTier).toHaveBeenCalledWith('priority');
  open(); fireEvent.click(screen.getByRole('menuitemradio', { name: /^Standard/ }));
  expect(native.onSelectServiceTier).toHaveBeenCalledWith(null);
});

it('model management stays at the menu bottom, even when the catalog is empty', () => {
  const onManageModels = vi.fn();
  render(<ComposerModelMenu model="" modelOptions={[]} effort="default" effortOptions={[]} onSelectModel={vi.fn()}
    onSelectEffort={vi.fn()} modelsLoading={false} onManageModels={onManageModels} />);
  fireEvent.click(screen.getByRole('button', { name: /Select model/ }));
  const manage = screen.getByRole('menuitem', { name: 'Manage models' });
  expect(screen.getByRole('menu').lastElementChild).toBe(manage);
  fireEvent.click(manage);
  expect(onManageModels).toHaveBeenCalledOnce();
  expect(screen.queryByRole('menu')).toBeNull();
});

it('native approval settings announce next-turn timing only after a successful save in the same view', async () => {
  let finish!: (response: Response) => void;
  vi.spyOn(api.sessionMetadata, 'updateSettings').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const onPermissionSettingsChange = vi.fn();
  const hook = renderHook(({ sessionId }) => useNativeComposerControls({ provider: 'codex', sessionId, draftScope: 'draft', snapshot: snapshot(),
    onRefresh: vi.fn().mockResolvedValue(undefined), onPermissionSettingsChange }), { initialProps: { sessionId: 'session-a' } });
  act(() => hook.result.current.controls!.onSelectApprovalPolicy('never'));
  expect(onPermissionSettingsChange).toHaveBeenCalledExactlyOnceWith('session-a', 'saving');
  await act(async () => finish(response({})));
  expect(onPermissionSettingsChange).toHaveBeenLastCalledWith('session-a', 'saved');
  onPermissionSettingsChange.mockClear();
  act(() => hook.result.current.controls!.onSelectApprovalPolicy('on-request'));
  await act(async () => finish(response({}, 409)));
  expect(onPermissionSettingsChange).toHaveBeenCalledExactlyOnceWith('session-a', 'saving');
  onPermissionSettingsChange.mockClear();
  act(() => hook.result.current.controls!.onSelectApprovalPolicy('never'));
  hook.rerender({ sessionId: 'session-b' });
  hook.rerender({ sessionId: 'session-a' });
  await act(async () => finish(response({})));
  expect(onPermissionSettingsChange).toHaveBeenCalledExactlyOnceWith('session-a', 'saving');
});

it('conversation mode uses the composer menu surface and preserves unknown native choices', () => {
  const select = vi.fn();
  render(<ComposerConversationModeMenu mode={undefined} onSelectMode={select} disabled={false} />);
  expect(screen.getByRole('button', { name: 'Conversation mode: Unknown' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Conversation mode/ }));
  expect(screen.getAllByRole('menuitemradio').every((item) => item.getAttribute('aria-checked') === 'false')).toBe(true);
  fireEvent.click(screen.getByRole('menuitemradio', { name: /^Plan/ }));
  expect(select).toHaveBeenCalledWith('plan');
});

it.each([
  ['loading', 'Loading mode…'],
  ['error', 'Could not load mode'],
] as const)('conversation mode renders %s without implying a configuration choice', (status, label) => {
  render(<ComposerConversationModeMenu mode={undefined} status={status} error={status === 'error' ? 'Native read failed' : undefined}
    onSelectMode={vi.fn()} disabled />);
  const button = screen.getByRole('button', { name: `Conversation mode: ${label}` });
  expect(button.getAttribute('aria-busy')).toBe(String(status === 'loading'));
  if (status === 'error') expect(button.getAttribute('title')).toBe('Native read failed');
});
