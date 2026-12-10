import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { gunzipSync, inflateSync, zstdDecompressSync } from 'node:zlib';

import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import { resolveCodexCli } from '@/modules/providers/list/codex/codex-cli.js';
import type { CodexAppServerConnection } from '@/shared/index.js';

/** Native protocol tests use a real isolated CLI and a deterministic local Responses server. */
export async function createNativeCodexFixture(options: { attemptTitlePatch?: boolean; backgroundCommand?: boolean } = {}) {
  const parent = path.resolve('tmp/native-session-tests');
  await fs.mkdir(parent, { recursive: true });
  const root = await fs.mkdtemp(path.join(parent, 'run-'));
  const home = path.join(root, 'home');
  const project = path.join(root, 'project');
  const codexHome = path.join(home, '.codex');
  const temporary = path.join(root, 'temporary');
  await Promise.all([fs.mkdir(codexHome, { recursive: true }), fs.mkdir(project), fs.mkdir(temporary)]);
  const inputs: Array<{ marker: string; markers: string[]; titleRequest: boolean; tools: string[] }> = [];
  const holds = new Set<http.ServerResponse>();
  let serial = 0;
  let titlePatchAttempted = false;
  let backgroundCommandIssued = false;
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      try {
        if (request.method !== 'POST' || !request.url?.endsWith('/responses')) { response.writeHead(404); response.end(); return; }
        let bytes = Buffer.concat(chunks);
        if (request.headers['content-encoding'] === 'gzip') bytes = gunzipSync(bytes);
        if (request.headers['content-encoding'] === 'deflate') bytes = inflateSync(bytes);
        if (request.headers['content-encoding'] === 'zstd') bytes = zstdDecompressSync(bytes);
        const body = JSON.parse(bytes.toString('utf8'));
        const markers: string[] = (body.input ?? []).filter((item: { role?: string }) => item.role === 'user')
          .flatMap((item: { content?: Array<{ text?: string }> }) => item.content ?? [])
          .map((part: { text?: string }) => part.text).filter((text: unknown) => typeof text === 'string' && text.startsWith('native-test-'));
        const marker = markers.at(-1) ?? 'unmarked';
        const titleRequest = Boolean(body.text?.format?.schema?.properties?.title);
        inputs.push({ marker, markers, titleRequest, tools: (body.tools ?? []).map((tool: { name?: string; type?: string }) => tool.name ?? tool.type ?? '') });
        const id = ++serial;
        response.writeHead(200, { 'Content-Type': 'text/event-stream' });
        response.write(`event: response.created\ndata: ${JSON.stringify({ type: 'response.created', response: { id: `response-${id}` } })}\n\n`);
        if (marker.includes('-hold')) { holds.add(response); response.on('close', () => holds.delete(response)); return; }
        const patch = titleRequest && options.attemptTitlePatch && !titlePatchAttempted;
        if (patch) titlePatchAttempted = true;
        const background = !titleRequest && options.backgroundCommand && marker.includes('-background') && !backgroundCommandIssued;
        if (background) backgroundCommandIssued = true;
        const item = background ? { type: 'function_call', id: `command-${id}`, call_id: `command-call-${id}`, name: 'exec_command', arguments: JSON.stringify({ cmd: 'sleep 60', yield_time_ms: 1000, max_output_tokens: 50 }) }
          : patch ? { type: 'custom_tool_call', id: `patch-${id}`, call_id: `patch-call-${id}`, name: 'apply_patch', input: '*** Begin Patch\n*** Update File: title-protected.txt\n@@\n-protected\n+modified\n*** End Patch' } : { type: 'message', role: 'assistant', id: `message-${id}`, content: [{ type: 'output_text', text: titleRequest || marker.includes('-title') ? '{"title":"原生会话测试"}' : `reply ${marker}` }] };
        for (const event of [
          { type: 'response.output_item.done', item },
          { type: 'response.completed', response: { id: `response-${id}`, usage: { input_tokens: 5, output_tokens: 3, total_tokens: 8 } } },
        ]) response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
        response.end();
      } catch (error) { response.destroy(error instanceof Error ? error : new Error(String(error))); }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  await fs.writeFile(path.join(codexHome, 'config.toml'), [
    'model = "gpt-5.5"', 'model_provider = "native_fixture"', 'approval_policy = "never"', 'sandbox_mode = "read-only"',
    '[features]', 'plugins = false', 'shell_snapshot = false',
    '[model_providers.native_fixture]', 'name = "Local native protocol fixture"',
    `base_url = "http://127.0.0.1:${port}/v1"`, 'wire_api = "responses"', 'supports_websockets = false',
    'request_max_retries = 0', 'stream_max_retries = 0', '',
  ].join('\n'));
  const cli = resolveCodexCli();
  assert.ok(cli, 'A real Codex CLI is required for native protocol tests');
  const launch = { command: cli.executablePath, args: [], env: {
    ...process.env, HOME: home, CODEX_HOME: codexHome, CODEX_SQLITE_HOME: path.join(root, 'sqlite'), TMPDIR: temporary,
    OPENAI_API_KEY: 'native-fixture-only', OPENAI_BASE_URL: `http://127.0.0.1:${port}/v1`,
  } };
  return {
    root, project, inputs, launch, version: cli.probe.version,
    async run<T>(callback: (rpc: CodexProtocolClient, connection: CodexAppServerConnection) => Promise<T>): Promise<T> {
      return codexAppServer.withConnection((connection) => callback(new CodexProtocolClient(connection), connection));
    },
    async restart(): Promise<void> { await codexAppServer.closeConnections(); },
    async close(): Promise<void> {
      await codexAppServer.closeConnections();
      for (const hold of holds) hold.destroy();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** Native fixture tests wait for real engine state rather than guessing from timing. */
export async function waitForNative(predicate: () => boolean, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('Native protocol fixture did not reach its expected state.');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
