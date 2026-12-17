// Each deployment owns its cache and notification windows through the registration scope.
const APP_BASE_URL = new URL(self.registration.scope);
const CACHE_PREFIX = `cloudcli-${encodeURIComponent(APP_BASE_URL.pathname)}-`;
const CACHE_NAME = `${CACHE_PREFIX}v3`;
const appUrl = path => new URL(path.replace(/^\//, ''), APP_BASE_URL).href;
const isAppUrl = url => url.origin === APP_BASE_URL.origin && url.pathname.startsWith(APP_BASE_URL.pathname);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll([appUrl('/manifest.json')])));
  self.skipWaiting();
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (!isAppUrl(url)) return;
  const pathname = `/${url.pathname.slice(APP_BASE_URL.pathname.length)}`;
  // APIs and upgrades stay under their existing network/authentication owners.
  if (pathname === '/api' || pathname.startsWith('/api/') || pathname === '/ws') return;

  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(() => new Response(
      '<h1>Offline</h1><p>Please check your connection.</p>',
      { headers: { 'Content-Type': 'text/html' } },
    )));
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
  const tag = payload.data?.tag || `${payload.data?.sessionId || 'global'}:${payload.data?.code || 'default'}`;
  event.waitUntil((async () => {
    // A richer live notice owns the same completion tag while the page is open.
    // Retain it instead of replacing it with the background push's generic body.
    const existing = await self.registration.getNotifications({ tag });
    if (existing.some(notification => notification.data?.sessionNotice)) return;
    await self.registration.showNotification(payload.title || 'CloudCLI', {
      body: payload.body || '', icon: appUrl('/logo-256.png'), badge: appUrl('/logo-128.png'),
      data: payload.data || {}, tag, renotify: true,
    });
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const sessionId = event.notification.data?.sessionId;
  const provider = event.notification.data?.provider || null;
  const urlPath = sessionId ? `/session/${encodeURIComponent(sessionId)}` : '/';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async clients => {
    for (const client of clients) {
      if (isAppUrl(new URL(client.url))) {
        await client.focus();
        // The UI's React Router owns basename handling; send it the logical route.
        client.postMessage({ type: 'notification:navigate', sessionId: sessionId || null, provider, urlPath });
        return;
      }
    }
    return self.clients.openWindow(appUrl(urlPath));
  }));
});
