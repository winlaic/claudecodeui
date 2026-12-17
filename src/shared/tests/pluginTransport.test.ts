import { afterEach, expect, test, vi } from 'vitest';

const loadApi = async (platform = false) => {
  vi.stubEnv('VITE_IS_PLATFORM', String(platform));
  vi.resetModules();
  return (await import('@/shared/api')).api;
};

const token = (signature: string) => {
  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
  return `header.${payload}.${signature}`;
};

afterEach(() => {
  Reflect.deleteProperty(window, '__ROUTER_BASENAME__');
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

for (const prefix of ['', '/preview', '/api']) {
  test(`plugin assets and XHR upload resolve one prefix (${prefix || 'root'})`, async () => {
    Reflect.set(window, '__ROUTER_BASENAME__', prefix);
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetch);
    const api = await loadApi();
    await api.plugins.asset('test plugin', 'dist/index.js');
    const asset = `${prefix}/api/plugins/test%20plugin/assets/dist%2Findex.js`;
    expect(fetch.mock.calls[0][0]).toBe(asset);
    expect(api.plugins.assetUrl('test plugin', 'dist/index.js')).toBe(asset);
    expect(api.uploadFilesUrl('project/id')).toBe(`${prefix}/api/file-tree/projects/project%2Fid/files/upload`);
  });
}

test('WebSocket URLs use the host prefix and refresh credentials on reconnect', async () => {
  Reflect.set(window, '__ROUTER_BASENAME__', '/preview');
  const api = await loadApi();
  for (const signature of ['first', 'rotated']) {
    const current = token(signature);
    localStorage.setItem('auth-token', current);
    const url = new URL(api.plugins.websocketUrl('test plugin'));
    expect(url.protocol).toBe(window.location.protocol === 'https:' ? 'wss:' : 'ws:');
    expect(url.host).toBe(window.location.host);
    expect(url.pathname).toBe('/preview/plugin-ws/test%20plugin');
    expect(url.searchParams.get('token')).toBe(current);
  }
});

test('platform WebSockets rely on cookies and do not expose a bearer token', async () => {
  localStorage.setItem('auth-token', token('platform'));
  const api = await loadApi(true);
  expect(new URL(api.plugins.websocketUrl('example')).searchParams.has('token')).toBe(false);
});
