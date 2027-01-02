// DENTE Patient PWA Service Worker (24/7 Offline Resilient, Zero-PHI Cache)
const CACHE_NAME = "dente-patient-cache-v2";
const STATIC_ASSETS = [
  "/",
  "/app.js",
  "/manifest.json"
];

function isSensitiveOrApiRequest(url) {
  try {
    const parsed = new URL(url);
    return parsed.pathname.startsWith("/api/") || parsed.pathname === "/api";
  } catch {
    return true;
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.map(async (k) => {
          if (k !== CACHE_NAME) {
            await caches.delete(k);
            return;
          }
          const cache = await caches.open(k);
          const reqs = await cache.keys();
          await Promise.all(
            reqs
              .filter((r) => isSensitiveOrApiRequest(r.url))
              .map((r) => cache.delete(r))
          );
        })
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "CLEAR_PORTAL_CACHE") {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
    );
  }
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  // Never cache /api/* responses (PHI / medical secrecy under 152-FZ / 323-FZ art. 13).
  if (isSensitiveOrApiRequest(event.request.url)) return;
  if (!event.request.url.startsWith(self.location.origin)) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.ok && response.type === "basic") {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
