import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { CODEX_PREDEFINED_MODELS, CodexProviderModels } from '@/modules/providers/list/codex/codex-models.provider.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexConnectionService } from '@/modules/providers/list/codex/codex-connection.service.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import type { CodexAppServerConnection } from '@/shared/index.js';

const require = createRequire(import.meta.url);

const nativeModel = (model = 'gpt-6.3-astra', overrides: Partial<Awaited<ReturnType<typeof codexAppServer.listModels>>[number]> = {}): Awaited<ReturnType<typeof codexAppServer.listModels>>[number] => ({
  id: `picker-${model}`, model, displayName: model, description: 'Native catalog description',
  hidden: false, isDefault: true,
  supportedReasoningEfforts: [{ reasoningEffort: 'persistent', description: 'Keep working' }],
  defaultReasoningEffort: 'persistent', upgrade: null, upgradeInfo: null, availabilityNux: null,
  modelSpecialty: null, inputModalities: ['text'], supportsPersonality: false,
  multiAgentVersion: null, additionalSpeedTiers: [], serviceTiers: [], defaultServiceTier: null,
  availableAccessPrograms: null, ...overrides,
});

test('native catalog replaces static options and preserves model ids, defaults and new effort levels', async () => {
  const adapter = new CodexProviderModels(async () => [
    nativeModel('visible', { isDefault: false, supportedReasoningEfforts: [] }),
    nativeModel('gpt-6.3-astra', { serviceTiers: [{ id: 'priority', name: 'Fast', description: '1.5x usage' }], defaultServiceTier: 'priority' }), nativeModel(), nativeModel('hidden', { hidden: true }),
  ]);
  const catalog = await adapter.getSupportedModels();
  assert.deepEqual(catalog.OPTIONS.map((option) => option.value), ['visible', 'gpt-6.3-astra']);
  assert.equal(catalog.DEFAULT, 'gpt-6.3-astra');
  assert.deepEqual(catalog.OPTIONS[1].serviceTiers, [{ id: 'priority', name: 'Fast', description: '1.5x usage' }]);
  assert.equal(catalog.OPTIONS[1].defaultServiceTier, 'priority');
  assert.equal(catalog.OPTIONS[0].effort, undefined);
  assert.deepEqual(catalog.OPTIONS[1].effort, {
    default: 'persistent', values: [{ value: 'persistent', description: 'Keep working' }],
  });
});

test('concurrent discovery is shared and expired catalogs refresh automatically', async () => {
  let now = 0;
  let calls = 0;
  const adapter = new CodexProviderModels(async () => { calls++; return [nativeModel(`generation-${calls}`, { isDefault: false })]; }, () => now);
  const [first, concurrent] = await Promise.all([adapter.getSupportedModels(), adapter.getSupportedModels()]);
  assert.equal(calls, 1);
  assert.deepEqual(first, concurrent);
  assert.equal(first.DEFAULT, 'generation-1');
  now = 299_999;
  await adapter.getSupportedModels();
  assert.equal(calls, 1);
  now = 300_000;
  assert.equal((await adapter.getSupportedModels()).DEFAULT, 'generation-2');
  assert.equal(calls, 2);
});

test('errors and empty discovery keep the last successful catalog and retry after 30 seconds', async () => {
  let now = 0;
  let calls = 0;
  const adapter = new CodexProviderModels(async () => {
    calls++;
    if (calls === 2) throw new Error('offline');
    return calls === 3 ? [] : [nativeModel(`generation-${calls}`)];
  }, () => now);
  const initial = await adapter.getSupportedModels();
  now = 300_000;
  assert.deepEqual(await adapter.getSupportedModels(), initial);
  now += 29_999;
  await adapter.getSupportedModels();
  assert.equal(calls, 2);
  now++;
  assert.deepEqual(await adapter.getSupportedModels(), initial);
  now += 30_000;
  assert.equal((await adapter.getSupportedModels()).DEFAULT, 'generation-4');
});

test('explicit refresh bypasses the fresh cache while retaining the last successful catalog on failure', async () => {
  let calls = 0;
  const adapter = new CodexProviderModels(async () => {
    if (++calls === 3) throw new Error('offline');
    return [nativeModel(`generation-${calls}`)];
  }, () => 0);
  assert.equal((await adapter.getSupportedModels()).DEFAULT, 'generation-1');
  assert.equal((await adapter.getSupportedModels()).DEFAULT, 'generation-1');
  assert.equal((await adapter.getSupportedModels(true)).DEFAULT, 'generation-2');
  assert.equal((await adapter.getSupportedModels(true)).DEFAULT, 'generation-2');
  assert.equal(calls, 3);
});

test('static fallback is used only before discovery succeeds and is replaced on recovery', async () => {
  for (const failure of [async () => [], async () => { throw new Error('timeout'); }]) {
    let now = 0;
    let calls = 0;
    const adapter = new CodexProviderModels(async () => ++calls === 1 ? failure() : [nativeModel()], () => now);
    assert.deepEqual(await adapter.getSupportedModels(), CODEX_PREDEFINED_MODELS);
    now = 30_000;
    assert.equal((await adapter.getSupportedModels()).DEFAULT, 'gpt-6.3-astra');
  }
});

test('native discovery reads all pages on a disposable connection and rejects cursor loops', async (t) => {
  t.mock.method(codexAppServer, 'resolveCommand', () => ({ command: 'unused', args: [], env: {} }));
  t.mock.method(CodexConnectionService.prototype, 'withConnection', async (...[_launch, run, signal, owner]: Parameters<CodexConnectionService['withConnection']>) => {
    assert.ok(signal);
    assert.equal(owner, undefined);
    return run({} as CodexAppServerConnection);
  });
  const cursors: unknown[] = [];
  t.mock.method(CodexProtocolClient.prototype, 'call', async (method: string, params: { includeHidden?: boolean; cursor?: string }) => {
    assert.equal(method, 'model/list');
    assert.equal(params.includeHidden, false);
    cursors.push(params.cursor);
    return { data: [nativeModel(params.cursor ? 'page-2' : 'page-1')], nextCursor: params.cursor ? null : 'next' };
  });
  assert.deepEqual((await codexAppServer.listModels()).map((model) => model.model), ['page-1', 'page-2']);
  assert.deepEqual(cursors, [undefined, 'next']);
  t.mock.method(CodexProtocolClient.prototype, 'call', async () => ({ data: [nativeModel()], nextCursor: 'loop' }));
  await assert.rejects(codexAppServer.listModels(), /repeated.*cursor/);
});

const findCodexModel = (value: string) =>
  CODEX_PREDEFINED_MODELS.OPTIONS.find((option) => option.value === value);

/**
 * Runs the Codex CLI that chats spawn, with a throwaway CODEX_HOME so no user
 * config or login is read. Resolve the directly bundled CLI launcher so the
 * model metadata check follows the same dependency as the app-server.
 */
const runChatCodexCli = async (args: string[]): Promise<string> => {
  const packageJsonPath = require.resolve('@openai/codex/package.json');
  const { bin } = require('@openai/codex/package.json') as { bin: { codex: string } };
  const codexHome = await mkdtemp(path.join(os.tmpdir(), 'cloudcli-codex-models-'));
  try {
    return execFileSync(process.execPath, [path.join(path.dirname(packageJsonPath), bin.codex), ...args], {
      encoding: 'utf8',
      env: { ...process.env, CODEX_HOME: codexHome },
      // Piped, not inherited: the CLI warns on stderr that it skips its helper
      // binaries under a temp CODEX_HOME, which these commands do not need.
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30_000,
    });
  } finally {
    await rm(codexHome, { recursive: true, force: true });
  }
};

test('lists GPT-6 Sol and GPT-6 Luna with the effort levels the Codex CLI accepts', () => {
  const sol = findCodexModel('gpt-6-sol');
  assert.equal(sol?.label, 'GPT-6 Sol');
  assert.equal(sol?.effort?.default, 'medium');
  assert.deepEqual(
    sol?.effort?.values.map((effort) => effort.value),
    ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  );

  const luna = findCodexModel('gpt-6-luna');
  assert.equal(luna?.label, 'GPT-6 Luna');
  assert.equal(luna?.effort?.default, 'medium');
  assert.deepEqual(
    luna?.effort?.values.map((effort) => effort.value),
    ['low', 'medium', 'high', 'xhigh', 'max'],
  );
});

test('lists GPT-6.1 Sol and GPT-6.1 Terra with the effort levels the Codex CLI accepts', () => {
  const sol = findCodexModel('gpt-6.1-sol');
  assert.equal(sol?.label, 'GPT-6.1 Sol');
  assert.equal(sol?.effort?.default, 'low');
  assert.deepEqual(
    sol?.effort?.values.map((effort) => effort.value),
    ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  );

  const terra = findCodexModel('gpt-6.1-terra');
  assert.equal(terra?.label, 'GPT-6.1 Terra');
  assert.equal(terra?.effort?.default, 'low');
  assert.deepEqual(
    terra?.effort?.values.map((effort) => effort.value),
    ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  );
});

test('lists only models the bundled Codex CLI has metadata for', async () => {
  // Any other model still runs, but on fallback metadata: the CLI warns "Model
  // metadata ... not found" (the chat never shows it), sends no default effort
  // and leaves tools such as apply_patch out. Codex 0.158.0 dropped gpt-5.4
  // from its bundled catalog. The CLI also matches a model by slug prefix,
  // which hands it another model's metadata, so each entry must be a slug.
  const { models } = JSON.parse(await runChatCodexCli(['debug', 'models', '--bundled'])) as {
    models: Array<{ slug: string }>;
  };
  const bundledSlugs = new Set(models.map((model) => model.slug));
  assert.deepEqual(
    CODEX_PREDEFINED_MODELS.OPTIONS
      .map((option) => option.value)
      .filter((value) => !bundledSlugs.has(value)),
    [],
  );
});

test('defaults Codex chats to a model the picker lists', () => {
  assert.ok(
    CODEX_PREDEFINED_MODELS.OPTIONS.some((option) => option.value === CODEX_PREDEFINED_MODELS.DEFAULT),
    `DEFAULT ${CODEX_PREDEFINED_MODELS.DEFAULT} is not a listed Codex model`,
  );
});

test('bundles a Codex CLI new enough to know the GPT-6.1 Sol and Terra models', () => {
  // The GPT-6.1 models entered the CLI's bundled catalog in 0.160.0. An older
  // CLI still sends the request, but on fallback metadata: it warns
  // "Model metadata ... not found" and quietly drops `ultra` to a lower tier.
  const { version } = require('@openai/codex/package.json') as { version: string };
  const [major, minor] = version.split('.').map(Number);
  assert.ok(major > 0 || minor >= 160, `bundled @openai/codex ${version} predates 0.160.0`);
});

test('bundles a Codex CLI new enough to know the GPT-6 Sol and Luna models', () => {
  // Codex only ships metadata for gpt-6-sol / gpt-6-luna from 0.155.0 on. An
  // older CLI still sends the request, but on fallback metadata: it warns
  // "Model metadata ... not found" and quietly drops `ultra` to `medium`.
  const { version } = require('@openai/codex/package.json') as { version: string };
  const [major, minor] = version.split('.').map(Number);
  assert.ok(major > 0 || minor >= 155, `bundled @openai/codex ${version} predates 0.155.0`);
});
