import { afterEach, expect, it, vi } from 'vitest';

import { api, authenticatedFetch } from '@/shared/api';
import { appPath } from '@/shared/utils';

afterEach(() => { Reflect.deleteProperty(window, '__ROUTER_BASENAME__'); vi.unstubAllGlobals(); });

it('preserves the original URLs when no deployment prefix is configured', () => {
  expect(appPath('/api/projects')).toBe('/api/projects');
  expect(appPath('/ws')).toBe('/ws');
});

it('resolves root application paths without changing external URLs or duplicating the prefix', () => {
  Reflect.set(window, '__ROUTER_BASENAME__', '/preview/');
  expect(appPath('/api/projects?limit=20')).toBe('/preview/api/projects?limit=20');
  expect(appPath('/preview/api/projects')).toBe('/preview/api/projects');
  expect(appPath('/logo.svg')).toBe('/preview/logo.svg');
  expect(appPath('/ws')).toBe('/preview/ws');
  expect(appPath('https://example.test/api')).toBe('https://example.test/api');
  expect(appPath('//example.test/image.png')).toBe('//example.test/image.png');
});

it('uses the same explicit prefix for authentication, authenticated requests and plugin assets', async () => {
  Reflect.set(window, '__ROUTER_BASENAME__', '/preview');
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', fetch);
  await api.auth.status();
  await authenticatedFetch('/api/projects');
  expect(fetch.mock.calls.map(call => call[0])).toEqual(['/preview/api/auth/status', '/preview/api/projects']);
  expect(api.plugins.assetUrl('test-plugin', 'icon.svg')).toBe('/preview/api/plugins/test-plugin/assets/icon.svg');
});
