// Service worker: lets Mystery Player work offline.
// Bump VERSION whenever you change the app files so installed phones pick up the new version.
const VERSION = "mp-v4";
const FILES = ["./", "index.html", "app.js", "games.js", "i18n.js", "players.json", "countries.json", "manifest.json"];
const EXTRAS = ["kits.json", "kit_overrides.json"];  // nice to have: a missing one must not break offline mode

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION)
    .then(c => c.addAll(FILES).then(() => Promise.all(EXTRAS.map(f => c.add(f).catch(() => null)))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Stale-while-revalidate for the app's own files: answer instantly from the cache,
// then refresh the cache in the background. Google Fonts are cached the same way.
// The server API (/api/...) is never cached: rankings and the Daily must be live.
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  const ours = url.origin === location.origin;
  if (ours && url.pathname.startsWith("/api/")) return;
  const fonts = /fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (!ours && !fonts) return;
  e.respondWith(caches.open(VERSION).then(async cache => {
    const cached = await cache.match(e.request, { ignoreSearch: ours });
    const network = fetch(e.request).then(res => {
      if (res.ok || res.type === "opaque") cache.put(e.request, res.clone());
      return res;
    }).catch(() => cached);
    return cached || network;
  }));
});
