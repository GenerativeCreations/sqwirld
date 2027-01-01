// SQWIRLD service worker — DELIBERATELY MINIMAL and AIRTIGHT against HZ-SW-STALE.
//
// WHY THIS EXISTS AT ALL: since Chrome 108(mobile)/112(desktop) a service worker is no longer
// required to *install* a PWA, but the algorithm that fires `beforeinstallprompt` (the custom
// "Install SQWIRLD" chip — WP-3A) still wants a controlling SW with a fetch handler. This SW
// provides exactly that, plus a small warm-load win by caching the heavy immutable assets.
//
// WHAT IT WILL NOT DO (the whole point): it NEVER caches game JS (`/js/*`), `index.html`,
// `/shared/*`, `/healthz`, `/admin/*`, `/manifest.webmanifest`, or the WebSocket. Those are all
// NETWORK-ONLY pass-through. The plan's WP-2 app-shell design cached game JS behind a
// PROTO-keyed network-first strategy; the hazard (HZ-SW-STALE) is that ANY caching of game code
// can strand a player on a stale client that PROTO-desyncs against a fresh server — the game's
// update path (the PROTO handshake + net.js's reload-on-mismatch) assumes a plain reload always
// fetches new code. Rather than *mitigate* that risk with a careful cache strategy we can't
// verify across real Railway deploy cycles, we make it STRUCTURALLY IMPOSSIBLE: the only things
// this SW ever caches are `/vendor/` (the vendored three.js, already immutable `max-age=86400`)
// and `/fonts/` (self-hosted woff2) — neither participates in the PROTO handshake. A deploy's
// fresh index.html + main.js are always fetched from the network, so a reload always installs the
// new client. There is no stale-code trap here to regress.
//
// Cache is versioned by CACHE_VERSION (mirror shared/proto.js's PROTO, or bump on a three/font
// swap); activate() evicts every other cache. Uses stale-while-revalidate so even the cached
// vendor/fonts self-heal on the next load.

const CACHE_VERSION = 'proto16'; // keep in step with shared/proto.js PROTO (busts vendor/font cache on a wave)
const CACHE = `sqwirld-assets-${CACHE_VERSION}`;
const CACHEABLE_PREFIXES = ['/vendor/', '/fonts/'];

self.addEventListener('install', () => {
  // No precache list — vendor/fonts populate lazily on first real use. Take over promptly.
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return; // never cache mutations; pass through
  let url;
  try { url = new URL(req.url); } catch { return; }
  if (url.origin !== self.location.origin) return; // cross-origin (incl. ws/wss) — untouched
  const cacheable = CACHEABLE_PREFIXES.some((p) => url.pathname.startsWith(p));
  if (!cacheable) return; // NETWORK-ONLY for game JS, index.html, /shared, health, admin, manifest
  event.respondWith(staleWhileRevalidate(req));
});

async function staleWhileRevalidate(req) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(req);
  const network = fetch(req)
    .then((res) => {
      if (res && res.status === 200 && res.type === 'basic') cache.put(req, res.clone());
      return res;
    })
    .catch(() => cached); // offline: fall back to whatever we have (may be undefined → normal failure)
  return cached || network;
}
