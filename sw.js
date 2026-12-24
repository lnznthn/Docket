// Service worker: keeps the app's own files on the device so it opens offline.
// The page is cached-first with a background refresh (stale-while-revalidate): it opens from the device at once and a
// fresh copy is fetched behind it, so the next launch runs the newest version. First paint never waits on the network.
// When that refresh brings a page that differs from the one stored, every open copy of the app is told ("page-ready") and shows a quiet "Update ready" message
// with a Reload button; an app that was only resumed (not launched again) asks the same question with a "check" message. Nothing reloads by itself.
// Fonts, icons and the manifest are cache-first. Requests to the sheet are never cached here.
const CACHE = 'docket-v2.0.1';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icons/mark-180.png', './icons/mark-192.png', './icons/mark-512.png',
  './fonts/inter-latin-400-normal.woff2', './fonts/inter-latin-500-normal.woff2', './fonts/inter-latin-600-normal.woff2', './fonts/inter-latin-700-normal.woff2', './fonts/space-grotesk-latin-700-normal.woff2'];

self.addEventListener('install', e => {
  // cache: 'reload' skips the browser's HTTP cache, which GitHub Pages lets hold files for 10 minutes
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  // Delete only this app's old caches: the other apps on this site keep theirs.
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('docket-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// Fetches the page, stores it, and tells the open copies when it differs from what was stored. Resolves to the response (or null when the network failed).
// On a launch, `opening` is the ID of the page being opened: a quick refresh can finish before that page exists, so it is waited for and told as well.
async function freshPage(cache, from, opening) {
  const was = await cache.match('./index.html');
  const res = await fetch(from, { cache: 'no-store' }).catch(() => null);
  if (!res || !res.ok) return null;
  const same = was ? (await was.clone().text()) === (await res.clone().text()) : true;
  await cache.put('./index.html', res.clone());
  if (!same) {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    open.forEach(c => c.postMessage({ type: 'page-ready' }));
    for (let i = 0; opening && !open.some(c => c.id === opening) && i < 50; i++) {
      const page = await self.clients.get(opening);
      if (page) { page.postMessage({ type: 'page-ready' }); break; }
      await new Promise(r => setTimeout(r, 100));
    }
  }
  return res;
}

self.addEventListener('message', e => {
  if (e.data && e.data.type === 'check') e.waitUntil(caches.open(CACHE).then(cache => freshPage(cache, new URL('./index.html', location.href).href)));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (e.request.mode === 'navigate') {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match('./index.html');
      const refresh = freshPage(cache, url.pathname, hit ? e.resultingClientId : '');
      if (hit) { e.waitUntil(refresh); return hit; }
      return (await refresh) || new Response('Offline', { status: 503 });
    })());
    return;
  }
  e.respondWith(caches.open(CACHE).then(async cache => {
    const hit = await cache.match(e.request);
    const net = fetch(e.request, { cache: 'no-store' }).then(res => { if (res.ok) cache.put(e.request, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    return (await net) || new Response('Offline', { status: 503 });
  }));
});
