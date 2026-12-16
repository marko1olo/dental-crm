// DENTE CRM — Root Service Worker Tombstone (canon 08N §4.1)
//
// The root page once shipped a rogue cache-first worker (cache-first on every
// request, including API GETs). Naively deleting this file strands already
// installed clients: the old worker serves the OLD index.html from its
// 'dente-pwa-shell-v7' cache forever, so a migration snippet in the new
// index.html never executes (verified live 2026-12-16: registrations stayed 1
// after reload). The only migration path is versioning the worker script
// itself: installed workers update to this tombstone, wipe legacy caches,
// unregister themselves and reload their clients. Nothing may re-register here.

const LEGACY_CACHE_PREFIX = "dente-pwa-shell-";

self.addEventListener("install", () => {
	self.skipWaiting();
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		(async () => {
			const keys = await caches.keys();
			await Promise.all(
				keys
					.filter((key) => key.indexOf(LEGACY_CACHE_PREFIX) === 0)
					.map((key) => caches.delete(key)),
			);
			const windowClients = await self.clients.matchAll({ type: "window" });
			await self.registration.unregister();
			for (const client of windowClients) {
				if (typeof client.navigate === "function") {
					client.navigate(client.url).catch(() => {});
				}
			}
		})(),
	);
});

// Pass-through: this worker must never serve anything from cache.
self.addEventListener("fetch", () => {});
