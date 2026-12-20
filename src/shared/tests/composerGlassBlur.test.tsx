import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, test } from 'vitest';

import { useComposerGlassBlur } from '@/shared/hooks/useComposerGlassBlur';
import { UiPreferencesProvider, useSetUiPreference } from '@/shared/context/UiPreferencesContext';
import { readUserPreference, resetUserPreferences, writeUserPreference } from '@/shared/userSettings';

beforeEach(() => { localStorage.clear(); resetUserPreferences(); });

test('blur changes synchronize readers, preserve toggles and survive a toggle write', () => {
  const view = renderHook(() => ({ blur: useComposerGlassBlur(), toggle: useSetUiPreference() }), {
    wrapper: ({ children }) => <UiPreferencesProvider>{children}</UiPreferencesProvider>,
  });
  expect(view.result.current.blur[0]).toBe(2);
  act(() => view.result.current.blur[1](0));
  act(() => view.result.current.toggle('showThinking', false));
  expect(view.result.current.blur[0]).toBe(0);
  expect(readUserPreference('uiPreferences', {})).toMatchObject({ composerGlassBlur: 0, showThinking: false });
  act(() => writeUserPreference('uiPreferences', { composerGlassBlur: 7, showThinking: false }));
  expect(view.result.current.blur[0]).toBe(7);
  view.unmount();
  const restored = renderHook(useComposerGlassBlur);
  expect(restored.result.current[0]).toBe(7);
});

test('invalid or out-of-range blur values cannot reach the renderer', () => {
  writeUserPreference('uiPreferences', { composerGlassBlur: 'bad' });
  const view = renderHook(useComposerGlassBlur);
  expect(view.result.current[0]).toBe(2);
  for (const value of [-1, 13, NaN, Infinity, 1.5]) {
    act(() => view.result.current[1](value));
    expect(view.result.current[0]).toBe(2);
  }
  act(() => view.result.current[1](12));
  expect(view.result.current[0]).toBe(12);
});
