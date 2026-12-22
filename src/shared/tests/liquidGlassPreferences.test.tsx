import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { useLiquidGlassPreferences } from '@/shared/hooks/useLiquidGlassPreferences';
import { LiquidGlassAppearance } from '@/shared/ui/LiquidGlass';
import { readUserPreference, resetUserPreferences, writeUserPreference } from '@/shared/userSettings';
import { isLiquidGlassRefractionDisabled, liquidGlassPreferenceCss, normalizeLiquidGlassPreferences, snapLiquidGlassValue } from '@/shared/utils';

vi.mock('@/shared/api', () => ({ api: { user: { savePreferences: vi.fn(async () => new Response('{}')) } } }));

afterEach(() => {
  cleanup();
  resetUserPreferences();
});

test('untrusted persisted values are bounded, invalid CSS and unknown properties are ignored', () => {
  expect(normalizeLiquidGlassPreferences({ blur: 200, bend: -20, dispersion: NaN, depth: Infinity, zoom: '2', shine: -1,
    tint: 'red;}body{display:none', corners: 'bad', stretch: 'normal', extra: true })).toEqual({ blur: 32, bend: -3, shine: 0, stretch: 'normal' });
  for (const value of [null, [], false, 'bad']) expect(normalizeLiquidGlassPreferences(value)).toEqual({});
  expect(liquidGlassPreferenceCss({})).toBe('');
});

test('live overrides persist through the existing store and reset only removes glass customizations', () => {
  writeUserPreference('uiPreferences', { keepProjectsExpanded: true, futureSetting: 42 });
  const { result } = renderHook(() => useLiquidGlassPreferences());
  const appearance = render(<LiquidGlassAppearance />);
  act(() => result.current.updatePreferences({ blur: 2, dispersion: 1.2, tint: '#11223388' }));
  expect(result.current.preferences).toMatchObject({ blur: 2, dispersion: 1.2, tint: '#11223388', preset: 'custom' });
  expect(appearance.container.textContent).toContain('--lg-blur:2px');
  expect(appearance.container.textContent).toContain('--lg-glass-dispersion:1.2');
  expect(JSON.parse(localStorage.getItem('user-preferences')!).uiPreferences.liquidGlass.blur).toBe(2);
  act(() => result.current.updatePreferences({ corners: 'squircle' }));
  expect(result.current.preferences.blur).toBe(2);
  act(() => writeUserPreference('uiPreferences', { keepProjectsExpanded: false, liquidGlass: { bend: 1 } }));
  expect(result.current.preferences).toEqual({ bend: 1 });
  act(() => result.current.updatePreferences(null));
  expect(readUserPreference('uiPreferences', {})).toEqual({ keepProjectsExpanded: false });
  expect(appearance.container.textContent).toBe('');
});

test('automatic enum selection removes that override and reset preserves unrelated preferences', () => {
  writeUserPreference('uiPreferences', { keepProjectsExpanded: true, futureSetting: 42, liquidGlass: { corners: 'squircle' } });
  const { result } = renderHook(() => useLiquidGlassPreferences());
  act(() => result.current.updatePreferences({ corners: undefined }));
  expect(result.current.preferences).toMatchObject({ preset: 'custom' });
  act(() => result.current.updatePreferences(null));
  expect(readUserPreference('uiPreferences', {})).toEqual({ keepProjectsExpanded: true, futureSetting: 42 });
});

test('zero snaps expensive glass effects off and low effects keeps frost while disabling optics', () => {
  expect(snapLiquidGlassValue('bend', 0.05)).toBe(0);
  expect(snapLiquidGlassValue('dispersion', 0.05)).toBe(0);
  expect(snapLiquidGlassValue('shine', 0.01)).toBe(0);
  expect(snapLiquidGlassValue('zoom', 0.5)).toBe(0.5);
  expect(isLiquidGlassRefractionDisabled({ blur: 6, bend: 0, dispersion: 0, shine: 0 })).toBe(true);
  expect(liquidGlassPreferenceCss({ blur: 6, bend: 0, dispersion: 0, shine: 0 })).toContain('--lg-blur:6px');
});
