import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { useLiquidGlassPreferences } from '@/shared/hooks/useLiquidGlassPreferences';
import { LiquidGlassAppearance } from '@/shared/ui/LiquidGlass';
import { LIQUID_GLASS_FULL_EFFECTS, LIQUID_GLASS_LOW_EFFECTS } from '@/shared/constants';
import { readUserPreference, resetUserPreferences, writeUserPreference } from '@/shared/userSettings';
import { getLiquidGlassDeviceGroup, isLiquidGlassRefractionDisabled, liquidGlassPreferenceCss, normalizeLiquidGlassPreferences, snapLiquidGlassValue } from '@/shared/utils';

vi.mock('@/shared/api', () => ({ api: { user: { savePreferences: vi.fn(async () => new Response('{}')) } } }));

afterEach(() => {
  cleanup();
  resetUserPreferences();
  vi.unstubAllGlobals();
});

test('untrusted persisted values are bounded, invalid CSS and unknown properties are ignored', () => {
  expect(normalizeLiquidGlassPreferences({ blur: 200, bend: -20, dispersion: NaN, depth: Infinity, zoom: '2', shine: -1,
    tint: '#11223388', corners: 'bad', stretch: 'normal', extra: true })).toEqual({ blur: 32, bend: -3, shine: 0, stretch: 'normal' });
  for (const value of [null, [], false, 'bad']) expect(normalizeLiquidGlassPreferences(value)).toEqual({});
  expect(liquidGlassPreferenceCss({})).toContain('--glass-theme-tint:#ffffff00');
  expect(liquidGlassPreferenceCss({})).toContain("[data-theme='dark']{--glass-theme-tint:#26384f00}");
  expect(liquidGlassPreferenceCss({ tintOpacity: 42 })).toContain('--glass-theme-tint:#ffffff94');
  expect(liquidGlassPreferenceCss({ tintOpacity: 42 })).toContain("[data-theme='dark']{--glass-theme-tint:#26384f94}");
  expect(normalizeLiquidGlassPreferences({ tintOpacity: 140 }).tintOpacity).toBe(100);
  expect(LIQUID_GLASS_FULL_EFFECTS).toMatchObject({ blur: 1.5, tintOpacity: 100 });
  expect(LIQUID_GLASS_LOW_EFFECTS).toMatchObject({ blur: 1.5, tintOpacity: 100, bend: 0 });
});

test('live overrides persist through the existing store and reset only removes glass customizations', () => {
  writeUserPreference('uiPreferences', { keepProjectsExpanded: true, futureSetting: 42 });
  const { result } = renderHook(() => useLiquidGlassPreferences());
  const appearance = render(<LiquidGlassAppearance />);
  act(() => result.current.updatePreferences({ blur: 2, dispersion: 1.2 }));
  expect(result.current.preferences).toMatchObject({ blur: 2, dispersion: 1.2, preset: 'custom' });
  expect(appearance.container.textContent).toContain('--lg-blur:2px');
  expect(appearance.container.textContent).toContain('--lg-glass-dispersion:1.2');
  expect(JSON.parse(localStorage.getItem('user-preferences')!).liquidGlassDesktop.blur).toBe(2);
  act(() => result.current.updatePreferences({ corners: 'squircle' }));
  expect(result.current.preferences.blur).toBe(2);
  act(() => writeUserPreference('liquidGlassDesktop', { bend: 1 }));
  expect(result.current.preferences).toMatchObject({ bend: 1, blur: 1.5, tintOpacity: 100, preset: 'custom' });
  act(() => result.current.updatePreferences(null));
  expect(readUserPreference('uiPreferences', {})).toEqual({ keepProjectsExpanded: true, futureSetting: 42 });
  expect(appearance.container.textContent).toContain('--glass-theme-tint:#ffffff00');
});

test('automatic enum selection removes that override and reset preserves unrelated preferences', () => {
  writeUserPreference('uiPreferences', { keepProjectsExpanded: true, futureSetting: 42, liquidGlass: { corners: 'squircle' } });
  const { result } = renderHook(() => useLiquidGlassPreferences());
  act(() => result.current.updatePreferences({ corners: undefined }));
  expect(result.current.preferences).toMatchObject({ preset: 'custom' });
  act(() => result.current.updatePreferences(null));
  expect(readUserPreference('uiPreferences', {})).toEqual({ keepProjectsExpanded: true, futureSetting: 42, liquidGlass: { corners: 'squircle' } });
  expect(readUserPreference('liquidGlassDesktop', null)).toMatchObject({ preset: 'full', blur: 1.5, tintOpacity: 100 });
});

test('zero snaps expensive glass effects off and low effects keeps frost while disabling optics', () => {
  expect(snapLiquidGlassValue('bend', 0.05)).toBe(0);
  expect(snapLiquidGlassValue('dispersion', 0.05)).toBe(0);
  expect(snapLiquidGlassValue('shine', 0.01)).toBe(0);
  expect(snapLiquidGlassValue('zoom', 0.5)).toBe(0.5);
  expect(isLiquidGlassRefractionDisabled({ blur: 6, bend: 0, dispersion: 0, shine: 0 })).toBe(true);
  expect(liquidGlassPreferenceCss({ blur: 6, bend: 0, dispersion: 0, shine: 0 })).toContain('--lg-blur:6px');
  expect(liquidGlassPreferenceCss({ blur: 1.5 })).toContain('.lg-menu-surface{--lg-blur:12px}');
  expect(liquidGlassPreferenceCss({ blur: 24 })).toContain('.lg-menu-surface{--lg-blur:24px}');
  expect(liquidGlassPreferenceCss({ blur: 0 })).toContain('.lg-menu-surface{--lg-blur:0px}');
});

test('text halo is bounded, disabled at zero and persists independently by device', () => {
  expect(normalizeLiquidGlassPreferences({ textHalo: 99 })).toEqual({ textHalo: 10 });
  expect(normalizeLiquidGlassPreferences({ textHalo: -1 })).toEqual({ textHalo: 0 });
  expect(normalizeLiquidGlassPreferences({ textHalo: NaN })).toEqual({});
  expect(snapLiquidGlassValue('textHalo', 0.05)).toBe(0);
  expect(liquidGlassPreferenceCss({ textHalo: 0 })).toContain('{--glass-text-halo:none;--glass-content-halo:none}');
  expect(liquidGlassPreferenceCss({ textHalo: 10 }).match(/drop-shadow\(/g)).toHaveLength(11);
  expect(liquidGlassPreferenceCss({ textHalo: 0.5 })).toContain('1.5px rgb(from var(--glass-text-halo-color) r g b / 0.4)');
  const desktop = renderHook(() => useLiquidGlassPreferences());
  act(() => desktop.result.current.updatePreferences({ textHalo: 2.5 }));
  expect(desktop.result.current.preset).toBe('custom');
  desktop.unmount();
  vi.stubGlobal('navigator', { userAgent: 'iPad', platform: 'iPad', maxTouchPoints: 5 });
  const mobile = renderHook(() => useLiquidGlassPreferences());
  expect(mobile.result.current.preferences.textHalo).toBeUndefined();
  act(() => mobile.result.current.updatePreferences({ textHalo: 0 }));
  expect(readUserPreference('liquidGlassMobile', {})).toMatchObject({ textHalo: 0 });
  expect(readUserPreference('liquidGlassDesktop', {})).toMatchObject({ textHalo: 2.5 });
  act(() => mobile.result.current.updatePreferences(null));
  expect(mobile.result.current.preferences.textHalo).toBeUndefined();
  expect(liquidGlassPreferenceCss(mobile.result.current.preferences)).toContain('--glass-text-halo:0 0 1.5px');
});

test.each([
  ['Windows laptop', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Win32', 10, 'desktop'],
  ['Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0, 'desktop'],
  ['Linux', 'Mozilla/5.0 (X11; Linux x86_64)', 'Linux x86_64', 0, 'desktop'],
  ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 'iPhone', 5, 'mobile'],
  ['Android phone', 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile', 'Linux armv8l', 5, 'mobile'],
  ['Android tablet', 'Mozilla/5.0 (Linux; Android 14; SM-X910)', 'Linux armv8l', 10, 'mobile'],
  ['iPad', 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)', 'iPad', 5, 'mobile'],
  ['iPad desktop UA', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5, 'mobile'],
])('%s selects the correct glass profile', (_name, userAgent, platform, maxTouchPoints, expected) => {
  expect(getLiquidGlassDeviceGroup({ userAgent, platform, maxTouchPoints })).toBe(expected);
});

test('phones and tablets default to low effects, can opt into full, and reset only their own profile', () => {
  writeUserPreference('uiPreferences', { liquidGlass: { blur: 2, dispersion: 1.2 } });
  const desktop = renderHook(() => useLiquidGlassPreferences());
  expect(desktop.result.current.preferences).toMatchObject({ blur: 2, dispersion: 1.2, tintOpacity: 100, preset: 'custom' });
  act(() => desktop.result.current.updatePreferences({ blur: 4 }));
  desktop.unmount();
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 14; Tablet)', platform: 'Linux armv8l', maxTouchPoints: 10 });
  const mobile = renderHook(() => useLiquidGlassPreferences());
  const appearance = render(<LiquidGlassAppearance />);
  expect(mobile.result.current.deviceGroup).toBe('mobile');
  expect(mobile.result.current.preset).toBe('low');
  expect(mobile.result.current.isDefault).toBe(true);
  expect(document.documentElement.getAttribute('data-glisse-refraction')).toBe('off');
  expect(appearance.container.textContent).toContain('--lg-blur:1.5px');
  act(() => mobile.result.current.selectPreset('full'));
  expect(mobile.result.current.preferences).toEqual(LIQUID_GLASS_FULL_EFFECTS);
  expect(mobile.result.current.preset).toBe('full');
  expect(mobile.result.current.isDefault).toBe(false);
  expect(document.documentElement.hasAttribute('data-glisse-refraction')).toBe(false);
  expect(appearance.container.textContent).toContain("[data-theme='dark']{--glass-theme-tint:#26384f00}");
  act(() => mobile.result.current.updatePreferences({ blur: 8 }));
  expect(mobile.result.current.preset).toBe('custom');
  act(() => mobile.result.current.updatePreferences(null));
  expect(mobile.result.current.preferences).toEqual(LIQUID_GLASS_LOW_EFFECTS);
  expect(mobile.result.current.isDefault).toBe(true);
  expect(readUserPreference('liquidGlassDesktop', {})).toMatchObject({ blur: 4, dispersion: 1.2 });
  expect(readUserPreference('uiPreferences', {})).toEqual({ liquidGlass: { blur: 2, dispersion: 1.2 } });
  appearance.unmount();
});
