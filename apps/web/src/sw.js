const VERSION = 'cred-__VERSION__', FILES = __FILES__;
self.addEventListener('install', (e) => e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES))));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('cred-') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('message', (e) => { if (e.data === 'atualizar') self.skipWaiting(); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  // O aplicativo abre do aparelho; a página oficial vem sempre da rede.
  if (e.request.mode === 'navigate') { if (u.pathname.startsWith('/app')) e.respondWith(caches.match('/app/', { cacheName: VERSION }).then((r) => r || fetch(e.request))); return; }
  e.respondWith(caches.match(e.request, { cacheName: VERSION, ignoreSearch: true }).then((r) => r || fetch(e.request)));
});
