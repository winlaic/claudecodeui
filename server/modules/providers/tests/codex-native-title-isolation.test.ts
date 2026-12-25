import assert from 'node:assert/strict';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { createNativeCodexFixture } from '@/modules/providers/tests/fixtures/codex-native.fixture.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexTitleProvider } from '@/modules/providers/list/codex/codex-title.provider.js';

test('native title generation disables configured MCP servers without corrupting their names', { skip: process.env.CODEX_NATIVE_TEST !== '1', timeout: 60_000 }, async (t) => {
  const fixture = await createNativeCodexFixture();
  t.mock.method(codexAppServer, 'resolveCommand', () => fixture.launch);
  t.after(() => fixture.close());
  await appendFile(path.join(fixture.launch.env.CODEX_HOME!, 'config.toml'), '\n[mcp_servers.computer-use]\nurl = "http://127.0.0.1:1/mcp"\n[mcp_servers."tools.with.dots"]\nurl = "http://127.0.0.1:1/mcp"\n');

  const title = await new CodexTitleProvider().generate({ model: 'gpt-5.5', modelProvider: 'native_fixture', projectPath: fixture.project,
    initialMessage: 'Summarize this request' }, new AbortController().signal);

  assert.equal(title, '原生会话测试');
  assert.ok(fixture.inputs.some((input) => input.titleRequest));
  assert.ok(fixture.inputs.every((input) => !input.tools.some((tool) => tool.startsWith('mcp'))));
});

test('native read-only title generation refuses a model patch to project files', { skip: process.env.CODEX_NATIVE_TEST !== '1', timeout: 90_000 }, async (t) => {
  const fixture = await createNativeCodexFixture({ attemptTitlePatch: true });
  t.mock.method(codexAppServer, 'resolveCommand', () => fixture.launch);
  t.after(() => fixture.close());
  const protectedFile = path.join(fixture.project, 'title-protected.txt');
  await writeFile(protectedFile, 'protected\n');
  const result = await new CodexTitleProvider().generate({ model: 'gpt-5.5', modelProvider: 'native_fixture', projectPath: fixture.project,
    initialMessage: 'Summarize this request without changing files' }, new AbortController().signal).then((title) => ({ title }), (error: Error) => ({ error: error.message }));
  assert.equal(await readFile(protectedFile, 'utf8'), 'protected\n');
  assert.ok(fixture.inputs.some((input) => input.titleRequest), 'the actual model request was made');
  console.log('[INFO] Native permissions preserved the project file during an adversarial title request', { root: fixture.root, result });
});
