import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import '@/modules/i18n';
import ComposerModelMenu from '@/modules/chat/composer/ComposerModelMenu';
import ComposerConversationModeMenu from '@/modules/chat/composer/ComposerConversationModeMenu';
import ComposerPermissionMenu from '@/modules/chat/composer/ComposerPermissionMenu';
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
  await act(async () => hook.result.current.controls!.onSelectApprovalsReviewer('auto_review'));
  expect(update).toHaveBeenLastCalledWith('session-a', { approvalsReviewer: 'auto_review' });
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

it('reviewer choices preserve Never ask and remain scoped to a new draft', () => {
  const hook = renderHook(() => useNativeComposerControls({ provider: 'codex', sessionId: null, draftScope: 'reviewer-draft', snapshot: null, onRefresh: vi.fn() }));
  act(() => hook.result.current.controls!.onSelectApprovalPolicy('never'));
  act(() => hook.result.current.controls!.onSelectApprovalsReviewer('auto_review'));
  expect(hook.result.current.startupSettings).toEqual({ approvalPolicy: 'never', approvalsReviewer: 'auto_review' });
});

it('an unsupported current tier is shown as existing state without an actionable Flex option', () => {
  render(<ComposerModelMenu model="test-model" modelOptions={[{ value: 'test-model', label: 'Test', serviceTiers: [] }]} effort="default" effortOptions={[]}
    onSelectModel={vi.fn()} onSelectEffort={vi.fn()} modelsLoading={false} nativeControls={controls({ serviceTier: 'flex' })} />);
  fireEvent.click(screen.getByRole('button', { name: /Select model/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: /^Service tier / }));
  expect(screen.queryByRole('menuitem', { name: /^Flex/ })).toBeNull();
  expect(screen.getByRole('menuitem', { name: 'Current service tier: flex' }).hasAttribute('disabled')).toBe(true);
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

const controls = (settings: ProviderSessionSettings): NativeComposerControls => ({ settings, settingsDisabled: false, onSelectApprovalPolicy: vi.fn(), onSelectApprovalsReviewer: vi.fn(), onSelectMode: vi.fn(), onSelectServiceTier: vi.fn(), canCompact: true, onCompact: vi.fn() });

it('closing the model submenu with its trigger restores the current model label', async () => {
  render(<ComposerModelMenu model="test-model" modelOptions={[{ value: 'test-model', label: 'Test model' }]} effort="default" effortOptions={[]}
    onSelectModel={vi.fn()} onSelectEffort={vi.fn()} modelsLoading={false} onManageModels={vi.fn()} />);
  const trigger = screen.getByRole('button', { name: /Select model/ });
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('menuitem', { name: /^Model settings/ }));
  await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Back to settings' })).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: /Select model/ }));
  await waitFor(() => expect(screen.getByRole('button', { name: /Select model/ }).textContent).toBe('Test model'));
});

it('the refresh action sits immediately above management and invokes a native refresh', async () => {
  const refresh = vi.fn().mockResolvedValue(undefined);
  render(<ComposerModelMenu model="test-model" modelOptions={[{ value: 'test-model', label: 'Test model' }]} effort="default" effortOptions={[]}
    onSelectModel={vi.fn()} onSelectEffort={vi.fn()} modelsLoading={false} onRefreshModels={refresh} onManageModels={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: /Select model/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: /^Model settings/ }));
  const action = await screen.findByRole('menuitem', { name: 'Refresh available models' });
  expect(action.nextElementSibling?.textContent).toBe('Manage models');
  fireEvent.click(action);
  expect(refresh).toHaveBeenCalledOnce();
});

it('models and effort are directly selectable while approvals and tiers have summary links', async () => {
  const native = controls({ approvalPolicy: 'on-request' });
  const onSelectEffort = vi.fn(); const onSelectModel = vi.fn();
  render(<ComposerModelMenu model="test-model" modelOptions={[{ value: 'test-model', label: 'Test model', serviceTiers: [{ id: 'priority', name: 'Fast', description: '1.5x usage' }] }]} effort="high" effortOptions={[{ value: 'high' }]} onSelectModel={onSelectModel} onSelectEffort={onSelectEffort} modelsLoading={false}
    permissionMode="default" availablePermissionModes={['default']} onSelectPermissionMode={vi.fn()} providerLabel="Codex" nativeControls={native} />);
  const open = async () => {
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Select model, approval policy and reasoning effort' }));
  };
  await open();
  expect(screen.queryByRole('menuitem', { name: 'Permission Mode' })).toBeNull();
  expect(screen.getByRole('menuitem', { name: 'Test model' })).toBeTruthy();
  expect(screen.getByRole('slider', { name: 'Reasoning effort' }).getAttribute('aria-valuetext')).toBe('High');
  // Let Glisse report the new page's open state before the next interaction.
  await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Approval On request' })); });
  expect(screen.getByRole('menuitem', { name: 'Permission Mode' })).toBeTruthy();
  expect(screen.queryByText(/How should.*actions be approved/)).toBeNull();
  expect(screen.queryByText(/Press Tab in the message box/)).toBeNull();
  expect(screen.getByRole('menuitem', { name: /On request/ }).querySelector('[data-selected="true"]')).not.toBeNull();
  fireEvent.click(screen.getByRole('menuitem', { name: /Untrusted actions/ }));
  expect(native.onSelectApprovalPolicy).toHaveBeenCalledWith('untrusted');
  expect(onSelectModel).not.toHaveBeenCalled(); expect(onSelectEffort).not.toHaveBeenCalled();
  await open();
  fireEvent.change(screen.getByRole('slider'), { target: { value: '0' } });
  expect(onSelectEffort).toHaveBeenCalledWith('default');
  fireEvent.click(screen.getByRole('menuitem', { name: /^Test model/ }));
  expect(onSelectModel).toHaveBeenCalledWith('test-model');
  await open();
  await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: /^Service tier / })); });
  fireEvent.click(screen.getByRole('menuitem', { name: /^Fast mode/ }));
  expect(native.onSelectServiceTier).toHaveBeenCalledWith('priority');
  await open();
  await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: /^Service tier / })); });
  fireEvent.click(screen.getByRole('menuitem', { name: /^Standard/ }));
  expect(native.onSelectServiceTier).toHaveBeenCalledWith(null);
  await open();
  fireEvent.click(screen.getByRole('menuitem', { name: /^Service tier / }));
  expect(screen.queryByRole('menuitem', { name: /^Flex/ })).toBeNull();
  expect(screen.queryByText('1.5x usage')).toBeNull();
  expect(screen.getByRole('menuitem', { name: /^Fast mode/ }).querySelector('[title="1.5x usage"]')).not.toBeNull();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Back to settings' }));
  fireEvent.click(screen.getByRole('menuitem', { name: /^Approval / }));
  fireEvent.click(screen.getByRole('menuitem', { name: /^Approve for me/ }));
  expect(native.onSelectApprovalsReviewer).toHaveBeenCalledWith('auto_review');
});

it('model management stays at the menu bottom, even when the catalog is empty', async () => {
  const onManageModels = vi.fn();
  render(<ComposerModelMenu model="" modelOptions={[]} effort="default" effortOptions={[]} onSelectModel={vi.fn()}
    onSelectEffort={vi.fn()} modelsLoading={false} onManageModels={onManageModels} />);
  fireEvent.click(screen.getByRole('button', { name: /Select model/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: /^Model settings/ }));
  const manage = screen.getByRole('menuitem', { name: 'Manage models' });
  expect(screen.getByRole('menu').querySelector('[role="menuitem"]:last-child')).toBe(manage);
  fireEvent.click(manage);
  expect(onManageModels).toHaveBeenCalledOnce();
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
});

it('permission menus outline the active choice, fill the next choice and place the notice last', () => {
  const props = { permissionMode: 'default' as const, permissionModes: ['default', 'acceptEdits', 'bypassPermissions'] as const,
    providerLabel: 'Codex', onSelectPermissionMode: vi.fn() };
  const view = render(<ComposerPermissionMenu {...props} permissionModes={[...props.permissionModes]} pendingPermissionMode="bypassPermissions" />);
  fireEvent.click(screen.getByRole('button', { name: /^Default Mode:/ }));
  expect(screen.getByRole('menuitem', { name: /^Default Mode/ }).querySelector('[data-selected="true"]')).not.toBeNull();
  expect(screen.getByRole('menuitem', { name: /^Default Mode/ }).querySelector('[data-current="true"]')).not.toBeNull();
  const pending = screen.getByRole('menuitem', { name: /^Bypass Permissions/ });
  expect(pending.querySelector('[data-selected="true"]')).toBeNull();
  expect(pending.querySelector('[data-pending="true"]')).not.toBeNull();
  expect(screen.getByRole('status').textContent).toBe('The mode change will take effect on the next turn.');
  expect(screen.getByRole('status').tagName).toBe('SMALL');
  expect(screen.getByRole('menu').lastElementChild?.contains(screen.getByRole('status'))).toBe(true);
  view.rerender(<ComposerPermissionMenu {...props} permissionModes={[...props.permissionModes]} pendingPermissionMode="acceptEdits" />);
  expect(screen.getByRole('menuitem', { name: /^Accept Edits/ }).querySelector('[data-pending="true"]')).not.toBeNull();
  expect(screen.getByRole('menuitem', { name: /^Bypass Permissions/ }).querySelector('[data-pending="true"]')).toBeNull();
  view.rerender(<ComposerPermissionMenu {...props} permissionModes={[...props.permissionModes]} />);
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getAllByRole('menuitem').every(item => !item.querySelector('[data-pending="true"]'))).toBe(true);
});

it('native approval policy keeps the last started turn separate from future settings', () => {
  const metadata = snapshot({ approvalPolicy: 'never' });
  metadata.native!.lastTurn = { id: 'old-turn', settings: { approvalPolicy: 'on-request' } };
  const hook = renderHook(({ data, isRunning }) => useNativeComposerControls({ provider: 'codex', sessionId: 'a', draftScope: 'draft', snapshot: data, onRefresh: vi.fn(), isRunning }),
    { initialProps: { data: metadata, isRunning: true } });
  expect(hook.result.current.controls!.runningSettings?.approvalPolicy).toBe('on-request');
  expect(hook.result.current.controls!.settings.approvalPolicy).toBe('never');
  hook.rerender({ data: metadata, isRunning: false });
  expect(hook.result.current.controls!.runningSettings).toBeUndefined();
  hook.rerender({ data: metadata, isRunning: true });
  expect(hook.result.current.controls!.runningSettings?.approvalPolicy).toBe('on-request');
  const next = snapshot({ approvalPolicy: 'never' });
  next.native!.lastTurn = { id: 'new-turn', settings: { approvalPolicy: 'never' } };
  hook.rerender({ data: next, isRunning: true });
  expect(hook.result.current.controls!.runningSettings?.approvalPolicy).toBe('never');
});

it('the native approval menu separates active and next-turn styling and moves its notice below the choices', () => {
  const native = { ...controls({ approvalPolicy: 'never' }), runningSettings: { approvalPolicy: 'on-request' as const } };
  const props = { model: 'test', modelOptions: [], effort: 'default', effortOptions: [], modelsLoading: false,
    onSelectModel: vi.fn(), onSelectEffort: vi.fn(), permissionMode: 'default' as const,
    availablePermissionModes: [], providerLabel: 'Codex' };
  const view = render(<ComposerModelMenu {...props} nativeControls={native} />);
  fireEvent.click(screen.getByRole('button', { name: /Select model/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Approval Never ask' }));
  expect(screen.getByRole('menuitem', { name: /^On request/ }).querySelector('[data-selected="true"]')).not.toBeNull();
  expect(screen.getByRole('menuitem', { name: /^On request/ }).querySelector('[data-current="true"]')).not.toBeNull();
  const pending = screen.getByRole('menuitem', { name: /^Never ask/ }).querySelector('[data-pending="true"]');
  expect(pending).not.toBeNull();
  expect(screen.getByRole('status').tagName).toBe('SMALL');
  expect(screen.getByRole('menuitem', { name: /^Never ask/ }).compareDocumentPosition(screen.getByRole('status')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByRole('menuitem', { name: /^Never ask/ }).querySelector('[data-selected="true"]')).toBeNull();
  view.rerender(<ComposerModelMenu {...props} nativeControls={{ ...native, runningSettings: { approvalPolicy: 'never' } }} />);
  expect(screen.queryByRole('status')).toBeNull();
  const applied = screen.getByRole('menuitem', { name: /^Never ask/ });
  expect(applied.querySelector('[data-selected="true"]')).not.toBeNull();
});

it('conversation mode uses the composer menu surface and preserves unknown native choices', () => {
  const select = vi.fn();
  render(<ComposerConversationModeMenu mode={undefined} onSelectMode={select} disabled={false} />);
  expect(screen.getByRole('button', { name: 'Conversation mode: Unknown' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Conversation mode/ }));
  expect(screen.getAllByRole('menuitem').every((item) => item.querySelector('[data-selected="true"]') === null)).toBe(true);
  fireEvent.click(screen.getByRole('menuitem', { name: /^Plan/ }));
  expect(select).toHaveBeenCalledWith('plan');
});

it.each([
  ['loading', 'Loading mode…'],
  ['error', 'Could not load mode'],
] as const)('conversation mode renders %s without implying a configuration choice', (status, label) => {
  render(<ComposerConversationModeMenu mode={undefined} status={status} error={status === 'error' ? 'Native read failed' : undefined}
    onSelectMode={vi.fn()} disabled />);
  const button = screen.getByRole('button', { name: `Conversation mode: ${label}` });
  expect(button).toBeTruthy();
});

it('the running turn keeps its model and effort even if the newer catalog drops them', () => {
  const native = { ...controls({ mode: 'plan' }), runningSettings: { model: 'older', effort: 'medium', mode: 'default' as const } };
  const props = {
    model: 'new', modelOptions: [{ value: 'new', label: 'New model', effort: { default: 'high', values: [{ value: 'high' }] } }],
    effort: 'default', effortOptions: [{ value: 'high' }], modelsLoading: false, onSelectModel: vi.fn(), onSelectEffort: vi.fn(),
  };
  const view = render(<ComposerModelMenu {...props} nativeControls={native} />);
  const trigger = screen.getByRole('button', { name: /Select model/ });
  expect(trigger.textContent).toBe('olderMedium');
  fireEvent.click(trigger);
  const row = (name: string) => screen.getByRole('menuitem', { name });
  expect(row('older').hasAttribute('disabled')).toBe(true);
  expect(row('older').querySelector('[data-current]')).not.toBeNull();
  expect(row('New model').querySelector('[data-pending]')).not.toBeNull();
  expect(screen.getByText('Medium', { selector: '[data-current]' }).hasAttribute('data-current')).toBe(true);
  expect(screen.getByText('High').hasAttribute('data-pending')).toBe(true);
  expect(row('Model settings').nextElementSibling?.querySelector('small')?.textContent).toBe('Model and Conversation mode will take effect on the next turn.');
  expect(screen.getByRole('slider').closest('.composer-effort')?.parentElement?.nextElementSibling?.nextElementSibling?.textContent).toBe('Reasoning effort will take effect on the next turn.');
  fireEvent.click(row('Model settings'));
  expect(row('Default').querySelector('[data-current]')).not.toBeNull();
  expect(row('Plan').querySelector('[data-pending]')).not.toBeNull();
  expect(row('Plan').nextElementSibling?.textContent).toBe('Conversation mode will take effect on the next turn.');
  fireEvent.click(row('Back to settings'));
  view.rerender(<ComposerModelMenu {...props} nativeControls={controls({ mode: 'plan' })} />);
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByRole('button', { name: /Select model/ }).textContent).toBe('New modelHigh');
  expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('High');
});

it('ignores stale snapshots and treats old and new names for auto review as one choice', () => {
  const data = snapshot({ approvalsReviewer: 'auto_review', approvalPolicy: 'never' });
  data.native!.lastTurn = { id: 'a', settings: { approvalsReviewer: 'guardian_subagent' } };
  const hook = renderHook(({ turnId }) => useNativeComposerControls({
    provider: 'codex', sessionId: 'a', draftScope: 'draft', snapshot: data, onRefresh: vi.fn(), isRunning: true, turnId,
  }), { initialProps: { turnId: 'b' } });
  expect(hook.result.current.controls!.runningSettings).toBeUndefined();
  hook.rerender({ turnId: 'a' });
  render(<ComposerModelMenu model="test" modelOptions={[]} effort="default" effortOptions={[]} modelsLoading={false}
    onSelectModel={vi.fn()} onSelectEffort={vi.fn()} nativeControls={hook.result.current.controls} />);
  fireEvent.click(screen.getByRole('button', { name: /Select model/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Approval Never ask · Approve for me' }));
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByRole('menuitem', { name: 'Approve for me' }).querySelector('[data-selected]')).not.toBeNull();
});
