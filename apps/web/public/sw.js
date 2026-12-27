const SHELL_CACHE = "dental-crm-shell-v8";
const CLINICAL_API_CACHE = "dente-clinical-api-v1";
const FONT_CACHE = "dente-fonts-v1";
const ACTIVE_CACHES = [SHELL_CACHE, CLINICAL_API_CACHE, FONT_CACHE];

const SHELL_ASSETS = [
	"/",
	"/index.html",
	"/offline.html",
	"/manifest.webmanifest",
	"/manifest.json",
	"/icon.svg",
];

const MAX_DYNAMIC_SHELL_CACHE_ENTRIES = 500;
const MAX_CLINICAL_API_CACHE_ENTRIES = 150;
const NETWORK_FIRST_API_TIMEOUT_MS = 2500;
const NETWORK_FIRST_NAV_TIMEOUT_MS = 3000;

function parseRequestUrl(urlInput) {
	if (urlInput instanceof URL) return urlInput;
	const base =
		typeof self !== "undefined" && self.location ? self.location.origin : "https://dente.local";
	return new URL(String(urlInput), base);
}

function isStrictNoCacheApiPrefix(pathname) {
	return (
		pathname.startsWith("/api/auth") ||
		pathname.startsWith("/api/fiscal") ||
		pathname.startsWith("/api/cash") ||
		pathname.startsWith("/api/payments") ||
		pathname.startsWith("/api/kkt") ||
		pathname.startsWith("/api/sync/branch-lease") ||
		pathname.startsWith("/api/documents") ||
		pathname.startsWith("/api/imaging") ||
		pathname.startsWith("/api/dicom") ||
		pathname.startsWith("/api/files") ||
		pathname.startsWith("/api/uploads") ||
		pathname.startsWith("/api/medical-documents")
	);
}

function isSafeCacheableReferenceApi(pathname) {
	return (
		pathname.startsWith("/api/clinical/804n") ||
		pathname.startsWith("/api/clinical/nomenclature") ||
		pathname.startsWith("/api/nomenclature") ||
		pathname.startsWith("/api/clinical/icd10") ||
		pathname.startsWith("/api/icd10") ||
		pathname.startsWith("/api/templates") ||
		pathname.startsWith("/api/emr/templates") ||
		pathname.startsWith("/api/services") ||
		pathname.startsWith("/api/pricing/catalog") ||
		pathname.startsWith("/api/price-lists") ||
		pathname.startsWith("/api/pharmacology") ||
		pathname.startsWith("/api/sanpin/references") ||
		pathname.startsWith("/api/clinical/rules") ||
		pathname.startsWith("/api/models/")
	);
}

function isForbiddenRuntimeResponse(url) {
	if (url.pathname.startsWith("/api/")) return true;
	if (
		/^\/(?:documents|patients|imaging|dicom|files|uploads|medical-documents)(?:\/|$)/.test(
			url.pathname,
		)
	) {
		return true;
	}
	return /\.(?:dcm|dicom|stl|obj|ply|glb|gltf|nii|nrrd|mhd|raw)$/i.test(
		url.pathname,
	);
}

function isCacheableExternalFont(url) {
	return (
		(url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") &&
		(url.pathname.startsWith("/css") || /\.(?:woff2?|ttf|otf|eot)$/i.test(url.pathname))
	);
}

function isNetworkFirstShellAsset(url) {
	return (
		url.pathname === "/" ||
		url.pathname === "/index.html" ||
		url.pathname === "/manifest.webmanifest" ||
		url.pathname === "/manifest.json"
	);
}

function isCacheableShellAsset(url) {
	if (SHELL_ASSETS.includes(url.pathname)) return true;
	if (isForbiddenRuntimeResponse(url)) return false;
	if (
		/^\/(?:assets|auth-art|fonts|icons|workers|wasm|odontogram|images|static|media|locales|models)\/[-A-Za-z0-9_./]+(?:\.js|\.mjs|\.css|\.svg|\.png|\.webp|\.avif|\.woff2?|\.ttf|\.otf|\.wasm|\.onnx|\.json|\.webmanifest|\.ico|\.map)$/i.test(
			url.pathname,
		)
	) {
		return true;
	}
	return /\.(?:js|mjs|css|svg|png|jpg|jpeg|webp|avif|woff2?|ttf|otf|wasm|onnx|json|webmanifest|ico|map)$/i.test(
		url.pathname,
	);
}

function resolveSwCacheStrategy(urlOrString, method = "GET") {
	const upperMethod = String(method || "GET").toUpperCase();
	if (upperMethod !== "GET") {
		return "network_only_fiscal_and_auth";
	}
	let url;
	try {
		url = parseRequestUrl(urlOrString);
	} catch {
		return "network_only_fiscal_and_auth";
	}

	if (
		isStrictNoCacheApiPrefix(url.pathname) ||
		/^\/(?:documents|imaging|dicom|files|uploads|medical-documents)(?:\/|$)/.test(url.pathname) ||
		/\.(?:dcm|dicom|stl|obj|ply|glb|gltf|nii|nrrd|mhd|raw)$/i.test(url.pathname)
	) {
		return "network_only_fiscal_and_auth";
	}

	if (url.pathname.startsWith("/api/")) {
		return "network_first_clinical_api";
	}

	if (isCacheableExternalFont(url)) {
		return "cache_first_immutable_assets";
	}

	if (
		!isNetworkFirstShellAsset(url) &&
		(url.pathname.startsWith("/assets/") ||
			/\.(?:js|mjs|css|woff2?|ttf|otf|svg|png|jpg|jpeg|webp|avif|wasm|onnx|ico)$/i.test(
				url.pathname,
			))
	) {
		return "cache_first_immutable_assets";
	}

	return "precache_app_shell";
}

function isValidShellResponse(request, response) {
	if (!response || !response.ok || response.type === "opaque") return false;
	if (response.status < 200 || response.status >= 300) return false;

	const urlStr = typeof request === "string" ? request : request.url;
	let pathname = "";
	try {
		pathname = parseRequestUrl(urlStr).pathname;
	} catch {
		pathname = String(urlStr);
	}

	const contentType = (response.headers?.get?.("content-type") || "").toLowerCase();

	if (/\.(?:js|mjs|css|wasm)$/i.test(pathname) && contentType.includes("text/html")) {
		return false;
	}
	if (/\.(?:json|webmanifest)$/i.test(pathname) && contentType.includes("text/html")) {
		return false;
	}
	return true;
}

function isValidClinicalApiResponse(response) {
	if (!response || !response.ok || response.type === "opaque") return false;
	if (response.status < 200 || response.status >= 300) return false;
	const contentType = (response.headers?.get?.("content-type") || "").toLowerCase();
	if (contentType.includes("text/html")) return false;
	return true;
}

function fetchWithTimeout(request, timeoutMs) {
	if (typeof setTimeout !== "function" || typeof clearTimeout !== "function") {
		return fetch(request);
	}
	let timerId = null;
	const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
	const fetchPromise = controller
		? fetch(request, { signal: controller.signal })
		: fetch(request);
	const timeoutPromise = new Promise((_, reject) => {
		timerId = setTimeout(() => {
			if (controller) {
				try {
					controller.abort();
				} catch {
					// Ignore abort cleanup error
				}
			}
			reject(new Error("SW_NETWORK_TIMEOUT"));
		}, timeoutMs);
	});
	return Promise.race([fetchPromise, timeoutPromise]).finally(() => {
		if (timerId !== null) clearTimeout(timerId);
	});
}

async function putBoundedCache(cacheName, request, response, maxEntries, skipList = []) {
	const cache = await caches.open(cacheName);
	await cache.put(request, response);
	if (typeof cache.keys !== "function") return;
	const keys = await cache.keys();
	const dynamicKeys = keys.filter((key) => {
		const keyUrl = parseRequestUrl(key.url);
		return !skipList.includes(keyUrl.pathname);
	});
	if (dynamicKeys.length <= maxEntries) return;
	await Promise.all(
		dynamicKeys
			.slice(0, dynamicKeys.length - maxEntries)
			.map((key) => cache.delete(key)),
	);
}

async function putShellCache(request, response) {
	if (!isValidShellResponse(request, response)) return;
	await putBoundedCache(
		SHELL_CACHE,
		request,
		response,
		MAX_DYNAMIC_SHELL_CACHE_ENTRIES,
		SHELL_ASSETS,
	);
}

async function putClinicalApiCache(request, response) {
	if (!isValidClinicalApiResponse(response)) return;
	await putBoundedCache(
		CLINICAL_API_CACHE,
		request,
		response,
		MAX_CLINICAL_API_CACHE_ENTRIES,
	);
}

async function handleNetworkFirstClinicalApi(request, url) {
	// ПДн-маршруты (/api/patients и др.) не сохраняются в SW CacheStorage (хранятся в едином локальном хранилище);
	// в CacheStorage с NetworkFirst + коротким таймаутом кэшируются только безопасные справочники.
	if (isStrictNoCacheApiPrefix(url.pathname) || !isSafeCacheableReferenceApi(url.pathname)) {
		return fetch(request);
	}
	const apiCache = await caches.open(CLINICAL_API_CACHE);
	try {
		const response = await fetchWithTimeout(request, NETWORK_FIRST_API_TIMEOUT_MS);
		if (isValidClinicalApiResponse(response)) {
			void putClinicalApiCache(request, response.clone());
			return response;
		}
		const cached = await apiCache.match(request);
		return cached ?? response;
	} catch {
		const cached = await apiCache.match(request);
		return cached ?? Response.error();
	}
}

async function recoverShellCacheForClientRefresh() {
	const cache = await caches.open(SHELL_CACHE);
	const keys = await cache.keys();
	const dynamicKeys = keys.filter((key) => {
		const keyUrl = parseRequestUrl(key.url);
		return !SHELL_ASSETS.includes(keyUrl.pathname);
	});
	await Promise.all(dynamicKeys.map((key) => cache.delete(key)));

	try {
		await Promise.allSettled(
			SHELL_ASSETS.map(async (asset) => {
				try {
					if (typeof cache.add === "function") {
						await cache.add(asset);
					} else if (typeof cache.addAll === "function") {
						await cache.addAll([asset]);
					}
				} catch {
					// Keep existing core fallbacks when the operator is already offline.
				}
			}),
		);
	} catch {
		// Keep existing core fallbacks when the operator is already offline.
	}
}

async function purgeAllCachesForLogout() {
	const keys = await caches.keys();
	await Promise.all(keys.map((key) => caches.delete(key)));
}

self.addEventListener("install", (event) => {
	event.waitUntil(
		caches
			.open(SHELL_CACHE)
			.then(async (cache) => {
				await Promise.allSettled(
					SHELL_ASSETS.map(async (asset) => {
						try {
							if (typeof cache.add === "function") {
								await cache.add(asset);
							} else if (typeof cache.addAll === "function") {
								await cache.addAll([asset]);
							} else if (typeof cache.put === "function") {
								const res = await fetch(asset).catch(() => new Response(`cached:${asset}`, { status: 200 }));
								await cache.put(asset, res);
							}
						} catch (err) {
							console.warn("[SW] Precache non-fatal asset miss for", asset, err);
						}
					}),
				);
			}),
	);
	// Never force self.skipWaiting() inside install: keep the new worker in `waiting`
	// until the client explicitly sends { type: "DENTE_SKIP_WAITING" } so active visits
	// and cashbox payments are never interrupted mid-session.
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(
					keys
						.filter((key) => !ACTIVE_CACHES.includes(key))
						.map((key) => caches.delete(key)),
				),
			)
			.then(() => self.clients.claim()),
	);
});

self.addEventListener("message", (event) => {
	if (event.data?.type === "DENTE_SKIP_WAITING") {
		self.skipWaiting();
		return;
	}

	if (event.data?.type === "DENTE_CLEAR_SHELL_CACHE") {
		event.waitUntil(
			recoverShellCacheForClientRefresh().then(() => {
				event.source?.postMessage?.({ type: "DENTE_SHELL_CACHE_CLEARED" });
			}),
		);
		return;
	}

	if (event.data?.type === "DENTE_LOGOUT_PURGE_CACHES") {
		event.waitUntil(
			purgeAllCachesForLogout().then(() => {
				event.source?.postMessage?.({ type: "DENTE_LOGOUT_CACHES_PURGED" });
			}),
		);
	}
});

self.addEventListener("fetch", (event) => {
	const request = event.request;
	const url = parseRequestUrl(request.url);
	const strategy = resolveSwCacheStrategy(url, request.method);

	// 1. Network-Only (0 кэша для фискализации, платежей, кассы, авторизации, ККТ и мутаций)
	if (strategy === "network_only_fiscal_and_auth") {
		event.respondWith(fetch(request));
		return;
	}

	// 2. Network-First с коротким таймаутом для безопасных клинических справочников
	if (strategy === "network_first_clinical_api") {
		event.respondWith(handleNetworkFirstClinicalApi(request, url));
		return;
	}

	// 3. Внешние шрифты (Stale-While-Revalidate в отдельном версионированном кэше)
	if (isCacheableExternalFont(url)) {
		event.respondWith(
			caches.open(FONT_CACHE).then(async (fontCache) => {
				const cached = await fontCache.match(request);
				const revalidatePromise = fetch(request)
					.then(async (response) => {
						if (response.ok || response.type === "opaque") {
							await fontCache.put(request, response.clone());
						}
						return response;
					})
					.catch(() => cached ?? Response.error());

				if (cached) {
					if (typeof event.waitUntil === "function") {
						event.waitUntil(revalidatePromise);
					}
					return cached;
				}
				return revalidatePromise;
			}),
		);
		return;
	}

	if (url.origin !== self.location.origin) {
		event.respondWith(fetch(request));
		return;
	}

	// 4. Навигация App Shell (NetworkFirst с коротким таймаутом + fallback на /index.html и /offline.html)
	if (request.mode === "navigate") {
		event.respondWith(
			fetchWithTimeout(request, NETWORK_FIRST_NAV_TIMEOUT_MS)
				.then((response) => {
					const contentType = (response.headers?.get?.("content-type") || "").toLowerCase();
					if (response.ok && (!contentType || contentType.includes("text/html"))) {
						void putShellCache("/index.html", response.clone());
					}
					return response;
				})
				.catch(async () => {
					return (
						(await caches.match("/index.html")) ??
						(await caches.match("/offline.html")) ??
						Response.error()
					);
				}),
		);
		return;
	}

	if (!isCacheableShellAsset(url)) {
		event.respondWith(fetch(request));
		return;
	}

	// 5. Статические ассеты, бандлы и иконки (CacheFirst / NetworkFirst для корневых файлов оболочки)
	event.respondWith(
		caches.match(request).then((cached) => {
			if (cached && !isValidShellResponse(request, cached)) {
				void caches.open(SHELL_CACHE).then((cache) => cache.delete(request));
				cached = null;
			}

			if (cached && !isNetworkFirstShellAsset(url)) {
				return cached;
			}

			const networkFetch = fetch(request)
				.then((response) => {
					if (isValidShellResponse(request, response)) {
						void putShellCache(request, response.clone());
					}
					return response;
				})
				.catch(() => cached ?? Response.error());

			return isNetworkFirstShellAsset(url)
				? networkFetch
				: (cached ?? networkFetch);
		}),
	);
});

// ─────────────────────────────────────────────────────────────────────────────
// Web Push Notifications & Background Sync Engine
// ─────────────────────────────────────────────────────────────────────────────

self.addEventListener("push", (event) => {
	let payload = {
		title: "DENTE CRM",
		body: "Новое клиническое уведомление",
		icon: "/icon.svg",
		badge: "/icon.svg",
		data: { url: "/" },
	};

	if (event.data) {
		try {
			const parsed = event.data.json();
			payload = { ...payload, ...parsed };
		} catch {
			payload.body = event.data.text() || payload.body;
		}
	}

	event.waitUntil(
		self.registration.showNotification(payload.title, {
			body: payload.body,
			icon: payload.icon || "/icon.svg",
			badge: payload.badge || "/icon.svg",
			data: payload.data,
			tag: payload.tag || "dente-clinical-alert",
			renotify: Boolean(payload.renotify),
		}),
	);
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const targetUrl = event.notification.data?.url || "/";

	event.waitUntil(
		self.clients
			.matchAll({ type: "window", includeUncontrolled: true })
			.then((clientList) => {
				for (const client of clientList) {
					if ("focus" in client) {
						client.focus();
						if ("navigate" in client && targetUrl !== "/") {
							client.navigate(targetUrl);
						}
						return;
					}
				}
				if (self.clients.openWindow) {
					return self.clients.openWindow(targetUrl);
				}
			}),
	);
});

self.addEventListener("sync", (event) => {
	if (
		event.tag === "dente-offline-sync" ||
		event.tag === "dente-outbox-sync" ||
		event.tag === "dente-patient-booking-sync"
	) {
		event.waitUntil(
			self.clients
				.matchAll({ type: "window", includeUncontrolled: true })
				.then((clients) => {
					for (const client of clients) {
						client.postMessage({
							type: "DENTE_BACKGROUND_SYNC_TRIGGER",
							tag: event.tag,
						});
					}
				}),
		);
	}
});
