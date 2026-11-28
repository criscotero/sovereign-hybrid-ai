/*
 * SOVEREIGN service worker — offline app shell.
 * Privacy rules: only SAME-ORIGIN GET requests for app files are cached. Cross-origin requests
 * (Firebase / Gemini / App Check) are never intercepted, cached or replayed. User data lives in
 * the encrypted IndexedDB vault, not here.
 */
const PREFIX = "sovereign-shell-";

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const res = await fetch("/sw-manifest.json", { cache: "no-store" });
    const { version, files } = await res.json();
    const cache = await caches.open(PREFIX + version);
    // Fetch in small batches so a slow link does not time the install out.
    for (let i = 0; i < files.length; i += 20) await cache.addAll(files.slice(i, i + 20));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const res = await fetch("/sw-manifest.json", { cache: "no-store" }).catch(() => null);
    const current = res && res.ok ? PREFIX + (await res.json()).version : null;
    for (const key of await caches.keys()) if (key.startsWith(PREFIX) && current && key !== current) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return; // never touch cloud/API traffic
  if (req.mode === "navigation") {
    // Network first so updates arrive; cached shell when offline.
    event.respondWith(fetch(req).catch(async () => (await caches.match("/", { ignoreVary: true })) ?? Response.error()));
    return;
  }
  // ignoreVary: static servers send "Vary: Origin" while module scripts carry an Origin header,
  // so a strict match misses and the app would fail to boot offline (observed 2026-11-14).
  event.respondWith((async () => (await caches.match(req, { ignoreSearch: true, ignoreVary: true })) ?? fetch(req))());
});
