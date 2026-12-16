import { afterEach, expect, it, vi } from 'vitest';

import { api, authenticatedFetch } from '@/shared/api';
import { appPath } from '@/shared/utils';

afterEach(() => { Reflect.deleteProperty(window, '__ROUTER_BASENAME__'); vi.unstubAllGlobals(); });

it('preserves the original URLs when no deployment prefix is configured', () => {
  expect(appPath('/api/projects')).toBe('/api/projects');
  expect(appPath('/ws')).toBe('/ws');
});

it('resolves logical application paths without changing external URLs', () => {
  Reflect.set(window, '__ROUTER_BASENAME__', '/preview/');
  expect(appPath('/api/projects?limit=20')).toBe('/preview/api/projects?limit=20');
  expect(appPath('/api/query?x=1')).toBe('/preview/api/query?x=1');
  expect(appPath('/api#section')).toBe('/preview/api#section');
  expect(appPath('/logo.svg')).toBe('/preview/logo.svg');
  expect(appPath('/ws')).toBe('/preview/ws');
  expect(appPath('https://example.test/api')).toBe('https://example.test/api');
  expect(appPath('//example.test/image.png')).toBe('//example.test/image.png');
});

it('keeps the API and asset namespaces when they match the deployment prefix', async () => {
  Reflect.set(window, '__ROUTER_BASENAME__', '/api');
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', fetch);
  await api.auth.status();
  await authenticatedFetch('/api/projects');
  expect(fetch.mock.calls.map(call => call[0])).toEqual(['/api/api/auth/status', '/api/api/projects']);
  Reflect.set(window, '__ROUTER_BASENAME__', '/assets');
  expect(appPath('/assets/main.js')).toBe('/assets/assets/main.js');
});

it('uses the same explicit prefix for authentication, authenticated requests and plugin assets', async () => {
  Reflect.set(window, '__ROUTER_BASENAME__', '/preview');
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', fetch);
  await api.auth.status();
  await authenticatedFetch('/api/projects');
  await api.system.health();
  expect(fetch.mock.calls.map(call => call[0])).toEqual(['/preview/api/auth/status', '/preview/api/projects', '/preview/health']);
  expect(api.plugins.assetUrl('test-plugin', 'icon.svg')).toBe('/preview/api/plugins/test-plugin/assets/icon.svg');
});
