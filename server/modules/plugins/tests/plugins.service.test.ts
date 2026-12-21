import assert from 'node:assert/strict';
import test from 'node:test';

import { createPluginsService } from '../plugins.service.js';

type Dependencies = Parameters<typeof createPluginsService>[0];

function dependencies(overrides: Partial<Dependencies> = {}): Dependencies {
  return {
    scanPlugins: () => [], readConfig: () => ({}), saveConfig: () => undefined,
    getPluginDirectory: () => null, getPluginsDirectory: () => '/plugins',
    resolveAsset: () => null, assetIsFile: () => false, contentType: () => 'text/plain',
    install: async () => ({ name: 'plugin', dirName: 'plugin' }),
    update: async () => ({ name: 'plugin', dirName: 'plugin' }),
    uninstall: async () => undefined, startServer: async () => 4000,
    stopServer: async () => undefined, getServerPort: () => undefined,
    isServerRunning: () => false, joinPath: (...parts) => parts.join('/'),
    logError: () => undefined, ...overrides,
  };
}

test('update restarts a running plugin server when the update fails', async () => {
  const operations: string[] = [];
  let running = true;
  const service = createPluginsService(dependencies({
    scanPlugins: () => [{ name: 'demo', dirName: 'demo', server: 'server.js' }],
    getPluginDirectory: () => '/plugins/demo',
    isServerRunning: () => running,
    stopServer: async () => { operations.push('stop'); running = false; },
    update: async () => { operations.push('pull'); throw new Error('git pull failed'); },
    startServer: async () => { operations.push('start'); running = true; return 4000; },
  }));
  await assert.rejects(service.update('demo'), /git pull failed/);
  assert.deepEqual(operations, ['stop', 'pull', 'start']);
});

test('a failed update does not start a plugin server that was not running', async () => {
  const operations: string[] = [];
  const service = createPluginsService(dependencies({
    scanPlugins: () => [{ name: 'demo', dirName: 'demo', server: 'server.js' }],
    getPluginDirectory: () => '/plugins/demo',
    update: async () => { operations.push('pull'); throw new Error('git pull failed'); },
    startServer: async () => { operations.push('start'); return 4000; },
  }));
  await assert.rejects(service.update('demo'), /git pull failed/);
  assert.deepEqual(operations, ['pull']);
});

test('setEnabled persists configuration and starts an enabled plugin server', async () => {
  const operations: string[] = [];
  const service = createPluginsService(dependencies({
    scanPlugins: () => [{ name: 'demo', dirName: 'demo', server: { entry: 'server.js' } }],
    getPluginDirectory: () => '/plugins/demo',
    saveConfig: () => operations.push('save'),
    startServer: async () => { operations.push('start'); return 4000; },
  }));
  await service.setEnabled('demo', true);
  assert.deepEqual(operations, ['save', 'start']);
});

test('repository sources persist independently of installed plugins and preserve runtime configuration', () => {
  let config: ReturnType<Dependencies['readConfig']> = { demo: { enabled: false, secrets: { token: 'kept' } } };
  const service = createPluginsService(dependencies({ readConfig: () => structuredClone(config), saveConfig: value => { config = value; } }));
  const source = { url: 'https://github.com/owner/plugin', branch: 'fix/a-b' };
  service.saveSource('demo', source.url, source.branch);
  assert.deepEqual(config.demo, { enabled: false, secrets: { token: 'kept' }, source });
  const reloaded = createPluginsService(dependencies({ readConfig: () => structuredClone(config) }));
  assert.deepEqual(reloaded.list().sources, { demo: source });
  assert.deepEqual(reloaded.list().plugins, []);
});

test('install forwards the chosen branch while blank branch retains the default', async () => {
  const requests: unknown[] = [];
  const service = createPluginsService(dependencies({ install: async (...args) => { requests.push(args); return { name: 'demo' }; } }));
  await service.install('https://github.com/owner/plugin', 'fix/terminal');
  await service.install('https://github.com/owner/plugin', '');
  assert.deepEqual(requests, [['https://github.com/owner/plugin', 'fix/terminal'], ['https://github.com/owner/plugin', undefined]]);
});

test('invalid sources never persist or install', async () => {
  const save = () => assert.fail('invalid source persisted');
  const install = async () => assert.fail('invalid source installed');
  const service = createPluginsService(dependencies({ saveConfig: save, install }));
  for (const branch of ['--upload-pack=bad', '../main', 'fix..main', 'fix branch', 'a.lock', '@', 12, null]) {
    assert.throws(() => service.saveSource('demo', 'https://github.com/owner/plugin', branch), /Invalid branch/);
    await assert.rejects(service.install('https://github.com/owner/plugin', branch), /Invalid branch/);
  }
  for (const url of ['file:///tmp/repo', 'https://', 'https://github.com/repo two', 'https://user:password@github.com/repo', 'https://github.com/repo?token=secret']) {
    assert.throws(() => service.saveSource('demo', url, ''), /URL|repository/);
  }
  assert.throws(() => service.saveSource('../demo', 'https://github.com/owner/plugin', ''), /Invalid plugin name/);
});
