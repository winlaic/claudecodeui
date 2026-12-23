import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { useWorkspaceViewPreferences } from '@/shared/hooks/useWorkspaceViewPreferences';
import { readUserPreference, resetUserPreferences, writeUserPreference } from '@/shared/userSettings';

vi.mock('@/shared/api', () => ({ api: { user: { savePreferences: vi.fn().mockResolvedValue({}) } } }));
beforeEach(() => resetUserPreferences());

it('defaults to hiding only the built-in terminal, and never hides Chat', () => {
  const { result } = renderHook(useWorkspaceViewPreferences);
  expect(result.current.hiddenViews).toEqual(['shell']);
  act(() => result.current.setViewVisible('chat', false));
  expect(result.current.hiddenViews).toEqual(['shell']);
  act(() => writeUserPreference('uiPreferences', { hiddenWorkspaceViews: ['chat', 'files', 4] }));
  expect(result.current.hiddenViews).toEqual(['files']);
});

it('shares saved visibility, preserves other preferences, and keeps plugins separate from the built-in terminal', () => {
  writeUserPreference('uiPreferences', { voiceEnabled: true, liquidGlass: { blur: 2 } });
  const first = renderHook(useWorkspaceViewPreferences);
  const second = renderHook(useWorkspaceViewPreferences);
  act(() => first.result.current.setViewVisible('plugin:terminal', false));
  act(() => first.result.current.setViewVisible('shell', true));
  expect(second.result.current.hiddenViews).toEqual(['plugin:terminal']);
  expect(readUserPreference('uiPreferences', {})).toEqual({ voiceEnabled: true, liquidGlass: { blur: 2 }, hiddenWorkspaceViews: ['plugin:terminal'] });
  second.unmount();
  const remount = renderHook(useWorkspaceViewPreferences);
  expect(remount.result.current.hiddenViews).toEqual(['plugin:terminal']);
});
