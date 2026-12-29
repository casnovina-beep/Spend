'use strict';
// Bump CACHE when you change any shell file, otherwise phones keep the old copy.
const CACHE = 'spend-shell-v4';
const SHELL = ['./', './index.html', './app.js', './logic.js', './manifest.webmanifest', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k.startsWith('spend-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.pathname.endsWith('/share-target')) {
    e.respondWith(handleShare(req));
    return;
  }
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  // The OCR engine (~5 MB, loaded only when a slip is read) is cached on first use, then works offline.
  if (url.pathname.indexOf('/vendor/') >= 0) { e.respondWith(vendorFirst(req)); return; }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req)));
});

async function vendorFirst(req) {
  const c = await caches.open('spend-vendor-v1');
  const hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) c.put(req, res.clone());
  return res;
}

// Android "Share" -> this app: stash the image, then open the app with ?shared=1.
async function handleShare(req) {
  try {
    const fd = await req.formData();
    const f = fd.getAll('slip').find((x) => typeof x !== 'string');
    if (f) {
      const c = await caches.open('spend-shared');
      await c.put(new URL('shared-slip', self.registration.scope).href,
        new Response(f, { headers: { 'content-type': f.type || 'image/jpeg' } }));
    }
  } catch (err) { /* fall through to a plain open of the app */ }
  return Response.redirect(new URL('./?shared=1', self.registration.scope).href, 303);
}
