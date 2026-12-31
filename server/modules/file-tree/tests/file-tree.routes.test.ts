import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { PassThrough } from 'node:stream';
import test from 'node:test';

import express, { type RequestHandler } from 'express';
import sharp from 'sharp';

import { createFileTreeRouter } from '@/modules/file-tree/file-tree.routes.js';
import { downloadRoutes } from '@/modules/downloads/index.js';
import type { FileTreeServices } from '@/shared/types.js';

function createFakeServices(overrides: Partial<FileTreeServices> = {}): FileTreeServices {
  const unexpectedOperation = async (): Promise<never> => {
    throw new Error('Unexpected File Tree service call');
  };

  return {
    browseWorkspace: unexpectedOperation,
    inspectFile: unexpectedOperation,
    createWorkspaceFolder: unexpectedOperation,
    readTextFile: unexpectedOperation,
    readImageFile: unexpectedOperation,
    openFile: unexpectedOperation,
    saveTextFile: unexpectedOperation,
    listProjectFiles: unexpectedOperation,
    createEntry: unexpectedOperation,
    renameEntry: unexpectedOperation,
    deleteEntry: unexpectedOperation,
    storeUploadedFiles: unexpectedOperation,
    ...overrides,
  };
}

const passUploadRequest: RequestHandler = (_request, _response, next) => next();

async function withFileTreeServer(
  services: FileTreeServices,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use('/api/downloads', downloadRoutes);
  app.use('/api/file-tree', createFileTreeRouter(
    services,
    passUploadRequest,
    { maximumFileSizeMegabytes: 200, maximumFileCount: 20 },
    { error: () => undefined },
  ));

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');

  try {
    const address = server.address() as AddressInfo;
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
}

test('artifact inspection grants a single native transfer that starts before EOF', async () => {
  const stream = new PassThrough();
  let opens = 0;
  const file = '/build/安装包.apk';
  const services = createFakeServices({
    inspectFile: async () => ({ kind: 'download', size: 4, contentType: 'application/octet-stream' }),
    openFile: async (projectId, filePath) => {
      assert.deepEqual([projectId, filePath], ['p1', file]);
      opens++;
      return { stream, size: 4, contentType: 'application/octet-stream' };
    },
  });
  await withFileTreeServer(services, async base => {
    const metadata = `${base}/api/file-tree/projects/p1/files/metadata?path=${encodeURIComponent(file)}`;
    const plain = await (await fetch(metadata)).json() as { downloadId?: string };
    assert.equal(plain.downloadId, undefined);
    const issue = await fetch(`${metadata}&download=true`, { headers: { 'X-Forwarded-Proto': 'https' } });
    const { downloadId } = await issue.json() as { downloadId: string };
    const cookie = issue.headers.get('set-cookie')!;
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    assert.match(cookie, /Secure/);
    assert.ok(cookie.includes(`Path=/api/downloads/${downloadId};`));
    const headers = { Cookie: cookie.split(';')[0] };
    assert.equal(opens, 0);
    const url = `${base}/api/downloads/${downloadId}`;
    assert.equal((await fetch(url)).status, 404);
    assert.equal((await fetch(url, { headers: { ...headers, 'Sec-Fetch-Site': 'cross-site' } })).status, 404);
    assert.equal((await fetch(url, { method: 'HEAD', headers })).status, 405);
    assert.equal(opens, 0);
    stream.write(Buffer.from([80, 75]));
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(3000) });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-length'), '4');
    assert.ok(response.headers.get('content-disposition')?.includes(encodeURIComponent('安装包.apk')));
    assert.match(response.headers.get('cache-control')!, /no-store/);
    assert.equal((await fetch(url, { headers })).status, 404);
    assert.equal(opens, 1);
    stream.end(Buffer.from([0, 255]));
    assert.deepEqual(Array.from(new Uint8Array(await response.arrayBuffer())), [80, 75, 0, 255]);
  });
});

test('project files route uses the File Tree API namespace and forwards the project id', async () => {
  const inputs: Parameters<FileTreeServices['listProjectFiles']>[] = [];
  const services = createFakeServices({
    listProjectFiles: async (...input) => {
      inputs.push(input);
      return [];
    },
  });

  await withFileTreeServer(services, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/file-tree/projects/project-1/files`);

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), []);
  });

  assert.deepEqual(inputs, [['project-1', { respectGitignore: false }]]);
});

test('project files route requests gitignore filtering when explicitly enabled', async () => {
  const inputs: Parameters<FileTreeServices['listProjectFiles']>[] = [];
  const services = createFakeServices({
    listProjectFiles: async (...input) => {
      inputs.push(input);
      return [];
    },
  });

  await withFileTreeServer(services, async (baseUrl) => {
    const response = await fetch(
      `${baseUrl}/api/file-tree/projects/project-1/files?respectGitignore=true`,
    );

    assert.equal(response.status, 200);
  });

  assert.deepEqual(inputs, [['project-1', { respectGitignore: true }]]);
});

test('filesystem mention browsing requests one-level file entries only when explicitly enabled', async () => {
  const inputs: Parameters<FileTreeServices['browseWorkspace']>[] = [];
  const services = createFakeServices({
    browseWorkspace: async (...input) => {
      inputs.push(input);
      return { path: '/workspace', suggestions: [{ name: 'README.md', path: '/workspace/README.md', type: 'file' }] };
    },
  });

  await withFileTreeServer(services, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/file-tree/browse-filesystem?path=%2Fworkspace&includeFiles=true`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { path: '/workspace', suggestions: [{ name: 'README.md', path: '/workspace/README.md', type: 'file' }] });
  });

  assert.deepEqual(inputs, [['/workspace', true]]);
});

test('image content requests return a bounded compressed variant and reject unknown variants', async () => {
  const source = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#829ab1' } }).jpeg().toBuffer();
  const services = createFakeServices({ readImageFile: async () => ({ content: source, contentType: 'image/jpeg', sourceKey: 'route-test:2400x1200' }) });

  await withFileTreeServer(services, async baseUrl => {
    const preview = await fetch(`${baseUrl}/api/file-tree/projects/project-1/files/content?path=screen.png&variant=preview`);
    assert.equal(preview.headers.get('X-Image-Variant'), 'preview');
    assert.equal(preview.headers.get('Content-Type'), 'image/webp');
    assert.deepEqual(await sharp(Buffer.from(await preview.arrayBuffer())).metadata().then(({ width, height }) => [width, height]), [480, 240]);
    const invalid = await fetch(`${baseUrl}/api/file-tree/projects/project-1/files/content?path=screen.png&variant=full`);
    assert.equal(invalid.status, 400);
  });
});

test('create route parses the transport payload before invoking the service', async () => {
  const inputs: Parameters<FileTreeServices['createEntry']>[0][] = [];
  const services = createFakeServices({
    createEntry: async (input) => {
      inputs.push(input);
      return {
        success: true,
        path: '/workspace/project/src/example.ts',
        name: input.name,
        type: input.type,
        message: 'File created successfully',
      };
    },
  });

  await withFileTreeServer(services, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/file-tree/projects/project-1/files/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        path: '/workspace/project/src',
        type: 'file',
        name: 'example.ts',
      }),
    });

    assert.equal(response.status, 200);
  });

  assert.deepEqual(inputs, [{
    projectId: 'project-1',
    parentPath: '/workspace/project/src',
    type: 'file',
    name: 'example.ts',
  }]);
});

test('create route rejects invalid entry types without calling the service', async () => {
  let createCalled = false;
  const services = createFakeServices({
    createEntry: async () => {
      createCalled = true;
      throw new Error('createEntry should not run for invalid input');
    },
  });

  await withFileTreeServer(services, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/file-tree/projects/project-1/files/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'link', name: 'example' }),
    });
    const payload = await response.json() as { error: string };

    assert.equal(response.status, 400);
    assert.equal(payload.error, 'Type must be "file" or "directory"');
  });

  assert.equal(createCalled, false);
});
