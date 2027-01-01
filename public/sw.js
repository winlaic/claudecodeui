// Each deployment owns its cache and notification windows through the registration scope.
const APP_BASE_URL = new URL(self.registration.scope);
const CACHE_PREFIX = `cloudcli-${encodeURIComponent(APP_BASE_URL.pathname)}-`;
const CACHE_NAME = `${CACHE_PREFIX}v3`;
const appUrl = path => new URL(path.replace(/^\//, ''), APP_BASE_URL).href;
const isAppUrl = url => url.origin === APP_BASE_URL.origin && url.pathname.startsWith(APP_BASE_URL.pathname);
const recoveryUrl = appUrl('/recovery.html');

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll([appUrl('/manifest.json'), recoveryUrl])));
  self.skipWaiting();
});

async function navigate(request) {
  const response = await fetch(request).catch(() => null);
  if (response && (response.status < 500 || response.headers.has('Content-Disposition'))) return response;
  // Only the public, self-contained recovery document is cached, never a
  // conversation or authenticated page. Keep the original URL and status.
  const fallback = await caches.open(CACHE_NAME).then(cache => cache.match(recoveryUrl)).catch(() => null);
  if (!fallback) return response || Response.error();
  return new Response(fallback.body, {
    status: response?.status ?? 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (!isAppUrl(url)) return;
  const pathname = `/${url.pathname.slice(APP_BASE_URL.pathname.length)}`;
  // APIs and upgrades stay under their existing network/authentication owners.
  if (pathname === '/api' || pathname.startsWith('/api/') || pathname === '/ws') return;

  if (event.request.mode === 'navigate') {
    if (event.request.method === 'GET') event.respondWith(navigate(event.request));
    return;
  }
  if (pathname.startsWith('/assets/')) {
    event.respondWith(caches.open(CACHE_NAME).then(async cache => {
      const cached = await cache.match(event.request);
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok) event.waitUntil(cache.put(event.request, response.clone()));
      return response;
    }));
    return;
  }
  event.respondWith(fetch(event.request).catch(() =>
    caches.open(CACHE_NAME).then(cache => cache.match(event.request)),
  ));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(names => Promise.all(
    names.filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME).map(name => caches.delete(name)),
  )));
  self.clients.claim();
});

self.addEventListener('push', event => {
  if (!event.data) return;
  let payload;
  try { payload = event.data.json(); }
  catch { payload = { title: 'CloudCLI', body: event.data.text() }; }
  event.waitUntil(enqueueNotification(() => displaySessionNotification(payload)));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const sessionId = event.notification.data?.sessionId;
  const provider = event.notification.data?.provider || null;
  const noticeEvent = event.notification.data?.notice?.event;
  const notificationSequence = event.notification.data?.notice?.sequence;
  const noticeId = event.notification.data?.noticeId || event.notification.data?.notice?.id;
  const urlPath = sessionId ? `/session/${encodeURIComponent(sessionId)}` : '/';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async clients => {
    for (const client of clients) {
      if (isAppUrl(new URL(client.url))) {
        await client.focus();
        // The UI's React Router owns basename handling; send it the logical route.
        client.postMessage({ type: 'notification:navigate', sessionId: sessionId || null, provider, urlPath, noticeId, noticeEvent, notificationSequence });
        return;
      }
    }
    const destination = new URL(appUrl(urlPath));
    if (Number.isSafeInteger(notificationSequence) && notificationSequence > 0) destination.searchParams.set('notification', notificationSequence);
    return self.clients.openWindow(destination.href);
  }));
});

// One serial delivery owner handles foreground messages and background push alike.
// Persist occurrence receipts so a delayed push cannot redisplay a card that already closed.
const NOTIFICATION_STATE_URL = appUrl('/__notification_state__');
let notificationDelivery = Promise.resolve();
let notificationState;
async function readNotificationState() {
  if (notificationState) return notificationState;
  const cache = await caches.open(CACHE_NAME);
  const stored = await cache.match(NOTIFICATION_STATE_URL);
  notificationState = stored ? await stored.json() : { seen: [], labels: {} };
  return notificationState;
}
async function saveNotificationState(state) {
  const cache = await caches.open(CACHE_NAME);
  await cache.put(NOTIFICATION_STATE_URL, new Response(JSON.stringify(state), { headers: { 'Content-Type': 'application/json' } }));
}
function enqueueNotification(operation) {
  const next = notificationDelivery.then(operation);
  notificationDelivery = next.catch(() => {});
  return next;
}
async function displaySessionNotification(payload) {
  const notice = payload.data?.notice;
  const state = await readNotificationState();
  const tag = notice ? `cloudcli:${notice.id}` : payload.data?.tag;
  if (notice && state.seen.includes(notice.id)) return;
  const existing = tag ? await self.registration.getNotifications({ tag }) : [];
  if (!existing.length) {
    const name = notice && Array.from(notice.sessionName);
    const titleLine = name && (name.length > 100 ? name.slice(0, 99).join('') + '…' : notice.sessionName);
    const label = notice && state.labels[notice.event];
    await self.registration.showNotification(notice?.projectName || payload.title || 'CloudCLI', {
      body: notice && label ? `${titleLine}\n${label}` : payload.body || '',
      icon: appUrl('/logo-256.png'), badge: appUrl('/logo-128.png'), silent: true, tag,
      data: { ...payload.data, ...(notice ? { sessionId: notice.sessionId, provider: notice.provider, sessionNotice: true, noticeId: notice.id } : {}) },
    });
  }
  if (notice) {
    state.seen.push(notice.id);
    state.seen = state.seen.slice(-512);
    await saveNotificationState(state);
  }
}
self.addEventListener('message', event => {
  if (event.data?.type === 'notification:configure') {
    event.waitUntil(enqueueNotification(async () => {
      const state = await readNotificationState();
      state.labels = event.data.labels;
      await saveNotificationState(state);
    }));
  } else if (event.data?.type === 'notification:show') {
    event.waitUntil(enqueueNotification(() => displaySessionNotification(event.data.payload)).then(
      () => event.ports[0]?.postMessage({ success: true }),
      error => event.ports[0]?.postMessage({ success: false, error: String(error) }),
    ));
  }
});
