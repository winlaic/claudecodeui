import assert from 'node:assert/strict';
import test from 'node:test';

import type { CliEnvironment, CliOutput } from '@/shared/types.js';

import { createCliService } from '../cli.service.js';

function createHarness() {
  const logMessages: string[] = [];
  const errorMessages: string[] = [];
  const environment: CliEnvironment = {};
  const output: CliOutput = {
    log: (message = '') => logMessages.push(message),
    error: (message = '') => errorMessages.push(message),
  };
  let serverStarts = 0;
  let sandboxArguments: string[] = [];
  const service = createCliService({
    applicationRoot: '/application',
    defaultDatabasePath: '/home/user/.cloudcli/auth.db',
    homeDirectory: '/home/user',
    packageMetadata: {
      version: '1.2.3',
      homepage: 'https://cloudcli.example',
      bugsUrl: 'https://cloudcli.example/issues',
    },
    environment,
    fileSystem: {
      pathExists: () => false,
      getFileStats: () => ({ size: 0, modifiedAt: new Date(0) }),
    },
    output,
    sandboxService: {
      execute: async (argumentsList) => {
        sandboxArguments = argumentsList;
        return 7;
      },
    },
    getLatestPackageVersion: async () => '1.2.3',
    updateGlobalPackage: () => undefined,
    startServer: async () => {
      serverStarts += 1;
    },
    startBrowserUseMcp: async () => undefined,
  });

  return {
    service,
    environment,
    logMessages,
    errorMessages,
    getServerStarts: () => serverStarts,
    getSandboxArguments: () => sandboxArguments,
  };
}

test('applies CLI options to the injected environment before starting the server', async () => {
  const harness = createHarness();

  const exitCode = await harness.service.run([
    '--port',
    '8080',
    '--database-path=/data/app.db',
  ]);

  assert.equal(exitCode, 0);
  assert.equal(harness.environment.SERVER_PORT, '8080');
  assert.equal(harness.environment.DATABASE_PATH, '/data/app.db');
  assert.equal(harness.getServerStarts(), 1);
});

test('passes only sandbox arguments to the injected sandbox service', async () => {
  const harness = createHarness();

  const exitCode = await harness.service.run(['sandbox', 'ls']);

  assert.equal(exitCode, 7);
  assert.deepEqual(harness.getSandboxArguments(), ['ls']);
});

test('returns a failure code for an unknown command without exiting the process', async () => {
  const harness = createHarness();

  const exitCode = await harness.service.run(['unknown']);

  assert.equal(exitCode, 1);
  assert.match(harness.errorMessages[0], /Unknown command: unknown/);
});

test('supports both prefix option syntaxes and passes a canonical prefix to startup', async () => {
  for (const argumentsList of [['--prefix', '/apps/chat/'], ['--prefix=/apps/chat/']]) {
    const harness = createHarness();
    assert.equal(await harness.service.run(argumentsList), 0);
    assert.equal(harness.environment.CLOUDCLI_PREFIX, '/apps/chat');
    assert.equal(harness.getServerStarts(), 1);
  }
});

test('the optional prefix preserves root startup and explicit root overrides the environment', async () => {
  const harness = createHarness();
  assert.equal(await harness.service.run([]), 0);
  assert.equal(harness.environment.CLOUDCLI_PREFIX, undefined);
  harness.environment.CLOUDCLI_PREFIX = '/old';
  assert.equal(await harness.service.run(['--prefix=/']), 0);
  assert.equal(harness.environment.CLOUDCLI_PREFIX, '');
});

test('prefix environment is canonicalized and CLI values take precedence', async () => {
  const harness = createHarness();
  harness.environment.CLOUDCLI_PREFIX = '/configured/';
  assert.equal(await harness.service.run([]), 0);
  assert.equal(harness.environment.CLOUDCLI_PREFIX, '/configured');
  assert.equal(await harness.service.run(['--prefix', '/override']), 0);
  assert.equal(harness.environment.CLOUDCLI_PREFIX, '/override');
});

test('missing or invalid prefix fails before starting the server', async () => {
  for (const argumentsList of [['--prefix'], ['--prefix', '--port', '8080'], ['--prefix', 'relative'], ['--prefix=/a/../b']]) {
    const harness = createHarness();
    assert.equal(await harness.service.run(argumentsList), 1);
    assert.equal(harness.getServerStarts(), 0);
    assert.ok(harness.errorMessages.length > 0);
  }
});
