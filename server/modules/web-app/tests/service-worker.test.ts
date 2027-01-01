import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

type Client = { url: string; focus: () => Promise<void>; postMessage: (message: unknown) => void };

function createWorker(scope: string, clients: Client[] = [], existingNotifications: Array<{ data?: { sessionNotice?: boolean } }> = [], stored = new Map<string, Response>(), fetchPage = async () => new Response('network')) {
  const handlers = new Map<string, (event: Record<string, unknown>) => void>();
  const installedUrls: string[] = [];
  const deletedCaches: string[] = [];
  const openedWindows: string[] = [];
  const notifications: Array<{ title: string; options: Record<string, unknown> }> = [];
  const cacheNames = ['cloudcli-%2Fapps%2Fchat%2F-v2', 'cloudcli-%2Fapps%2Fother%2F-v2', 'unrelated-app'];
  const context = vm.createContext({
    URL, Response,
    fetch: fetchPage,
    caches: {
      open: async () => ({ addAll: async (urls: string[]) => { installedUrls.push(...urls); }, match: async (url: string) => stored.get(url)?.clone(), put: async (url: string, response: Response) => { stored.set(url, response.clone()); } }),
      keys: async () => cacheNames,
      delete: async (name: string) => { deletedCaches.push(name); return true; },
    },
    self: {
      registration: { scope, getNotifications: async () => existingNotifications, showNotification: async (title: string, options: Record<string, unknown>) => { notifications.push({ title, options }); } },
      addEventListener: (name: string, handler: (event: Record<string, unknown>) => void) => handlers.set(name, handler),
      skipWaiting: () => undefined,
      clients: {
        claim: async () => undefined,
        matchAll: async () => clients,
        openWindow: async (url: string) => { openedWindows.push(url); },
      },
    },
  });
  vm.runInContext(fs.readFileSync('public/sw.js', 'utf8'), context);
  const dispatch = async (name: string, data: Record<string, unknown> = {}) => {
    const pending: Promise<unknown>[] = [];
    let intercepted = false;
    handlers.get(name)!({ ...data,
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
      respondWith: (promise: Promise<unknown>) => { intercepted = true; pending.push(promise); },
    });
    while (pending.length) await Promise.all(pending.splice(0));
    return intercepted;
  };
  const navigate = async (path: string) => {
    let result: Promise<Response> | undefined;
    handlers.get('fetch')!({
      request: { url: new URL(path, scope).href, mode: 'navigate', method: 'GET' },
      respondWith: (response: Promise<Response>) => { result = response; },
    });
    return result;
  };
  return { dispatch, navigate, installedUrls, deletedCaches, openedWindows, notifications, stored };
}

test('PWA installs its scoped manifest and only removes caches owned by that deployment', async () => {
  const worker = createWorker('https://example.test/apps/chat/');
  await worker.dispatch('install');
  assert.deepEqual(worker.installedUrls, ['https://example.test/apps/chat/manifest.json', 'https://example.test/apps/chat/recovery.html']);
  await worker.dispatch('activate');
  assert.deepEqual(worker.deletedCaches, ['cloudcli-%2Fapps%2Fchat%2F-v2']);
});

test('PWA leaves other deployments and API requests outside its fetch handler', async () => {
  const worker = createWorker('https://example.test/apps/chat/');
  for (const url of ['https://example.test/apps/other/assets/main.js', 'https://cdn.test/assets/main.js', 'https://example.test/apps/chat/api/projects']) {
    assert.equal(await worker.dispatch('fetch', { request: new Request(url) }), false);
  }
  assert.equal(await worker.dispatch('fetch', { request: new Request('https://example.test/apps/chat/assets/main.js') }), true);
});

test('failed document navigations keep the status and use only the public recovery page', async () => {
  const scope = 'https://example.test/app/';
  for (const status of [0, 502, 503, 504]) {
    const worker = createWorker(scope, [], [], new Map(), async () => {
      if (!status) throw new TypeError('offline');
      return new Response('<html>proxy failure</html>', { status });
    });
    worker.stored.set(scope + 'recovery.html', new Response('<main>Recovery</main>'));
    const page = await worker.navigate('session/private');
    assert.equal(page?.status, status || 503);
    assert.equal(page?.headers.get('cache-control'), 'no-store');
    assert.equal(await page?.text(), '<main>Recovery</main>');
    assert.equal(await worker.navigate('api/assets/files/file'), undefined);
    assert.deepEqual([...worker.stored.keys()], [scope + 'recovery.html']);
  }
});

test('notification assets and newly opened session windows stay inside the deployment', async () => {
  const worker = createWorker('https://example.test/apps/chat/');
  await worker.dispatch('push', { data: { json: () => ({ title: 'Done', data: { sessionId: 'one/two' } }) } });
  assert.equal(worker.notifications[0].options.icon, 'https://example.test/apps/chat/logo-256.png');
  assert.equal(worker.notifications[0].options.badge, 'https://example.test/apps/chat/logo-128.png');
  await worker.dispatch('notificationclick', { notification: { data: { sessionId: 'one/two' }, close: () => undefined } });
  assert.deepEqual(worker.openedWindows, ['https://example.test/apps/chat/session/one%2Ftwo']);
});

test('notifications focus only a matching deployment and pass its UI a logical route', async () => {
  const focused: string[] = [];
  const messages: unknown[] = [];
  const client = (url: string): Client => ({ url, focus: async () => { focused.push(url); }, postMessage: message => messages.push(message) });
  const worker = createWorker('https://example.test/apps/chat/', [client('https://example.test/apps/other/'), client('https://example.test/apps/chat/session/old')]);
  await worker.dispatch('notificationclick', { notification: { data: { sessionId: 'new' }, close: () => undefined } });
  assert.deepEqual(focused, ['https://example.test/apps/chat/session/old']);
  const message = messages[0] as { urlPath: string; sessionId: string };
  assert.equal(message.urlPath, '/session/new');
  assert.equal(message.sessionId, 'new');
  assert.deepEqual(worker.openedWindows, []);
});

test('a native click identifies the one durable notification to consume in an existing window', async () => {
  const messages: unknown[] = [];
  let closed = false;
  const worker = createWorker('https://example.test/apps/chat/', [{ url: 'https://example.test/apps/chat/session/old',
    focus: async () => {}, postMessage: message => messages.push(message) }]);
  await worker.dispatch('notificationclick', { notification: {
    data: { sessionId: 'target', provider: 'codex', notice: { id: 'run-102', sequence: 102 } }, close: () => { closed = true; },
  } });
  assert.equal(closed, true);
  const message = messages[0] as { notificationSequence: number; noticeId: string; sessionId: string };
  assert.equal(message.notificationSequence, 102);
  assert.equal(message.noticeId, 'run-102');
  assert.equal(message.sessionId, 'target');
});

test('a native click without an existing window carries only its occurrence cursor in the scoped deep link', async () => {
  const worker = createWorker('https://example.test/apps/chat/');
  await worker.dispatch('notificationclick', { notification: {
    data: { sessionId: 'one/two', notice: { id: 'run-102', sequence: 102 } }, close: () => {},
  } });
  assert.deepEqual(worker.openedWindows, ['https://example.test/apps/chat/session/one%2Ftwo?notification=102']);
});

test('a background push does not replace an existing live session notification', async () => {
  const worker = createWorker('https://example.test/apps/chat/', [], [{ data: { sessionNotice: true } }]);
  await worker.dispatch('push', { data: { json: () => ({ title: 'Old generic title', data: { tag: 'codex:session:run.stopped' } }) } });
  assert.equal(worker.notifications.length, 0);
});

test('foreground and background delivery race through one worker queue and show one occurrence', async () => {
  const worker = createWorker('https://example.test/apps/chat/');
  const notice = { id: 'run1', sessionId: 'session', provider: 'codex', projectName: 'Project A', sessionName: 'Conversation', event: 'finished' };
  const payload = { title: 'Project A', body: 'Conversation\nAgent finished', data: { notice } };
  await worker.dispatch('message', { data: { type: 'notification:configure', labels: { finished: 'Agent 工作完成' } } });
  await Promise.all([
    worker.dispatch('message', { data: { type: 'notification:show', payload }, ports: [] }),
    worker.dispatch('push', { data: { json: () => payload } }),
  ]);
  assert.equal(worker.notifications.length, 1);
  assert.equal(worker.notifications[0].title, 'Project A');
  assert.equal(worker.notifications[0].options.body, 'Conversation\nAgent 工作完成');
  assert.equal(worker.notifications[0].options.tag, 'cloudcli:run1');
});

test('a dismissed occurrence stays deduplicated after worker restart, and the next run still notifies', async () => {
  const stored = new Map<string, Response>();
  const first = createWorker('https://example.test/apps/chat/', [], [], stored);
  const payload = (id: string) => ({ title: 'Project A', body: 'Conversation\nRun failed', data: { notice: { id, sessionId: 'session', provider: 'codex', projectName: 'Project A', sessionName: 'Conversation', event: 'failed' } } });
  await first.dispatch('push', { data: { json: () => payload('failed1') } });
  const resumed = createWorker('https://example.test/apps/chat/', [], [], stored);
  await resumed.dispatch('push', { data: { json: () => payload('failed1') } });
  await resumed.dispatch('push', { data: { json: () => payload('failed2') } });
  assert.equal(resumed.notifications.length, 1);
  assert.equal(resumed.notifications[0].options.tag, 'cloudcli:failed2');
});
