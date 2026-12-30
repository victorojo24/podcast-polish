// CharisFolks Podcast Polish service worker. Version f48ff20e23
const SHELL = 'cf-shell-f48ff20e23', MODELS = 'cf-models', FONTS = 'cf-fonts';
const PRE = ['./', 'index.html', 'lame.min.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/favicon.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(PRE))));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('cf-shell-') && k !== SHELL) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('message', e => { if (e.data === 'skip') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin === location.origin) {
    if (/\/(asr|spk|bible|video)\//.test(u.pathname)) {            // big model files: cache once, keep
      e.respondWith(caches.open(MODELS).then(async c => (await c.match(r, { ignoreSearch: true })) || fetch(r).then(res => { if (res.ok) c.put(r, res.clone()); return res; })));
      return;
    }
    if (r.mode === 'navigate') {                           // the page: network first so updates arrive, cache when offline
      e.respondWith(fetch(r).then(res => { const k = res.clone(); caches.open(SHELL).then(c => c.put('index.html', k)); return res; }).catch(() => caches.match('index.html')));
      return;
    }
    e.respondWith(caches.match(r).then(m => m || fetch(r)));
    return;
  }
  if (/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) {   // fonts: stale while revalidate
    e.respondWith(caches.open(FONTS).then(async c => { const m = await c.match(r); const n = fetch(r).then(res => { c.put(r, res.clone()); return res; }).catch(() => m); return m || n; }));
  }
});
