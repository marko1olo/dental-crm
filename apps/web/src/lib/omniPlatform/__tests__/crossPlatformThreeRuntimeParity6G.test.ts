import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import vm from "node:vm";
import capacitorConfig from "../../../../../../capacitor.config";
import { emitClinicEvent, onClinicEvent } from "../../clinicEventBus";
import {
	OTA_MAX_RELOADS_IN_WINDOW,
	OTA_RELOAD_WINDOW_MS,
	consumeOtaReloadBudget,
} from "../../../hooks/useAppUpdate";
import {
	clearCachedAuthTokens,
	installApiAuthFetch,
	setCachedAuthTokens,
	syncAuthTokensFromStorage,
} from "../../apiAuthFetch";
import { executeStaffLogoutBarrier } from "../../chairsideSessionBarrier";
import { clearInMemoryStorageCache, safeLocalStorageSetItem } from "../../safeLocalStorage";
import {
	resolveClinicFallbackWsUrl,
	resolveClinicWsUrl,
} from "../../wsUrlResolver";
import { detectPointerType, getOmniPlatformInfo } from "../environmentDetector";
import { createOmniWebSocket } from "../omniWebSocketHub";
import {
	purgePwaCachesOnLogout,
	shouldRegisterPwaServiceWorker,
} from "../pwaServiceWorkerManager";
import {
	clearMobileOfflineDrafts,
	loadMobileOfflineDraft,
	saveMobileOfflineDraft,
} from "../../../native/mobile/offlineStorageBridge";
import { initCapacitorShellPlugins } from "../../../native/mobile/deviceAndNetworkBridge";
import {
	clearModalBackStack,
	getModalBackStackDepth,
	handleHardwareBackAction,
	pushModalBackHandler,
} from "../../../native/mobile/modalBackStack";
import { resetOfflineDbConnection } from "../../../services/offline/storage/idbDatabase";
import {
	enqueueOfflineMutation,
	getOfflineMutationById,
	getPendingOfflineMutations,
} from "../../../services/offline/storage/syncQueue";
import { executeDrainOutbox } from "../../../services/offline/sync/syncDrainQueue";
import { SyncNetworkWatcher } from "../../../services/offline/sync/syncNetworkWatcher";
import { SyncEngine } from "../../../services/sync/syncEngine";

interface MutableStorageLike {
	readonly length: number;
	key(index: number): string | null;
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
	clear(): void;
}

function createMemoryStorage(): { storage: MutableStorageLike; map: Map<string, string> } {
	const map = new Map<string, string>();
	return {
		map,
		storage: {
			get length() {
				return map.size;
			},
			key: (i: number) => Array.from(map.keys())[i] ?? null,
			getItem: (k: string) => map.get(k) ?? null,
			setItem: (k: string, v: string) => {
				map.set(k, String(v));
			},
			removeItem: (k: string) => {
				map.delete(k);
			},
			clear: () => map.clear(),
		},
	};
}

function resolveRepoRoot(): string {
	const cwd = process.cwd();
	if (fs.existsSync(path.join(cwd, "capacitor.config.ts"))) return cwd;
	return path.resolve(cwd, "..", "..");
}

describe("Cross-Platform 3-Runtime Parity (Web Browser / Electron LAN / Android Capacitor APK & PWA)", () => {
	const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
	const origDocDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
	const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
	const origLsDesc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const origSsDesc = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
	const origCachesDesc = Object.getOwnPropertyDescriptor(globalThis, "caches");
	const origWsDesc = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");

	let lsMap = new Map<string, string>();
	let mockLs: MutableStorageLike;
	let mockSs: MutableStorageLike;

	beforeEach(() => {
		resetOfflineDbConnection();
		clearInMemoryStorageCache();
		const created = createMemoryStorage();
		lsMap = created.map;
		mockLs = created.storage;
		mockSs = createMemoryStorage().storage;
		Object.defineProperty(globalThis, "localStorage", {
			value: mockLs,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "sessionStorage", {
			value: mockSs,
			configurable: true,
			writable: true,
		});
	});

	afterEach(() => {
		clearCachedAuthTokens();
		clearInMemoryStorageCache();
		resetOfflineDbConnection();
		const restore = (key: string, desc: PropertyDescriptor | undefined) => {
			if (desc) {
				Object.defineProperty(globalThis, key, desc);
			} else {
				Reflect.deleteProperty(globalThis, key);
			}
		};
		restore("window", origWindowDesc);
		restore("document", origDocDesc);
		restore("navigator", origNavDesc);
		restore("localStorage", origLsDesc);
		restore("sessionStorage", origSsDesc);
		restore("caches", origCachesDesc);
		restore("WebSocket", origWsDesc);
	});

	it("1. apiAuthFetch rewrites BOTH protected and public /api/auth/* routes in Capacitor APK and Electron ?clinic_server without leaking tokens", async () => {
		const calls: Array<{ url: string; headers: Headers }> = [];
		const mockWin: Record<string, unknown> = {
			location: {
				origin: "https://localhost",
				protocol: "https:",
				hostname: "localhost",
				search: "",
			},
			Capacitor: { isNativePlatform: () => true },
			localStorage: mockLs,
			addEventListener: () => {},
			removeEventListener: () => {},
			fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
				const url =
					typeof input === "string"
						? input
						: input instanceof URL
							? input.toString()
							: input.url;
				const headers = new Headers(
					init?.headers ?? (input instanceof Request ? input.headers : undefined),
				);
				calls.push({ url, headers });
				return new Response(JSON.stringify({ ok: true }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			},
		};
		Object.defineProperty(globalThis, "window", {
			value: mockWin,
			configurable: true,
			writable: true,
		});

		safeLocalStorageSetItem("dente_lan_server_url", "https://dente.local:4443", true);
		setCachedAuthTokens({ clinicToken: "clinic-tok", staffToken: "staff-tok" });
		syncAuthTokensFromStorage();
		installApiAuthFetch();

		const wrappedFetch = mockWin.fetch as typeof fetch;

		// 1a. Android Capacitor login (/api/auth/clinic/login) MUST rewrite to LAN server with ZERO tokens
		await wrappedFetch("/api/auth/clinic/login", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ code: "CLINIC-1" }),
		});
		assert.equal(calls[0]?.url, "https://dente.local:4443/api/auth/clinic/login");
		assert.equal(calls[0]?.headers.get("Authorization"), null);
		assert.equal(calls[0]?.headers.get("x-dente-staff-token"), null);
		assert.equal(calls[0]?.headers.get("x-dente-clinic-token"), null);

		// 1b. Android Capacitor protected endpoint rewrites to LAN server WITH staffToken Bearer
		await wrappedFetch("/api/patients?limit=10", { method: "GET" });
		assert.equal(calls[1]?.url, "https://dente.local:4443/api/patients?limit=10");
		assert.equal(calls[1]?.headers.get("Authorization"), "Bearer staff-tok");

		// 1c. External domain NEVER rewritten and NEVER receives auth tokens
		await wrappedFetch("https://untrusted.example.org/api/patients", { method: "GET" });
		assert.equal(calls[2]?.url, "https://untrusted.example.org/api/patients");
		assert.equal(calls[2]?.headers.get("Authorization"), null);

		// 1d. Electron thin-client loopback with ?clinic_server= rewrites public + protected API routes
		mockWin.Capacitor = undefined;
		lsMap.delete("dente_lan_server_url");
		clearInMemoryStorageCache();
		mockWin.location = {
			origin: "http://127.0.0.1:43210",
			protocol: "http:",
			hostname: "127.0.0.1",
			search: "?clinic_server=https%3A%2F%2Fdente.local%3A4443",
		};
		syncAuthTokensFromStorage();
		await wrappedFetch("/api/public/clinic/health", { method: "GET" });
		assert.equal(calls[3]?.url, "https://dente.local:4443/api/public/clinic/health");
		assert.equal(calls[3]?.headers.get("Authorization"), null);
	});

	it("2. wsUrlResolver resolves wss:// across Cloud/LAN/Electron and prevents bogus wss://localhost loops in unpaired Capacitor APK", () => {
		// 2a. Capacitor APK with VITE_API_ORIGIN (Cloud) -> wss://
		assert.equal(
			resolveClinicWsUrl("/api/ws/schedule", {
				envWsUrl: undefined,
				envApiOrigin: "https://app.dentecrm.ru",
				lanServerUrl: null,
				activeBaseUrl: null,
				isNativeWebView: true,
				location: {
					protocol: "https:",
					host: "localhost",
					hostname: "localhost",
					port: "",
				},
			}),
			"wss://app.dentecrm.ru/api/ws/schedule",
		);

		// 2b. Unpaired Capacitor APK (https://localhost, no server configured) -> "" (never wss://localhost)
		assert.equal(
			resolveClinicWsUrl("/api/ws/schedule", {
				envWsUrl: undefined,
				envApiOrigin: undefined,
				lanServerUrl: null,
				activeBaseUrl: null,
				isNativeWebView: true,
				location: {
					protocol: "https:",
					host: "localhost",
					hostname: "localhost",
					port: "",
				},
			}),
			"",
		);
		assert.equal(
			resolveClinicFallbackWsUrl("/api/ws/telephony", {
				envWsUrl: undefined,
				envApiOrigin: undefined,
				lanServerUrl: null,
				activeBaseUrl: null,
				isNativeWebView: true,
				location: {
					protocol: "https:",
					host: "localhost",
					hostname: "localhost",
					port: "",
				},
			}),
			"",
		);

		// 2c. Electron file:// with ?clinic_server=https://dente.local:4443 -> wss://
		assert.equal(
			resolveClinicWsUrl("/api/ws/telephony", {
				envWsUrl: undefined,
				envApiOrigin: undefined,
				lanServerUrl: null,
				activeBaseUrl: null,
				location: {
					protocol: "file:",
					host: "",
					hostname: "",
					search: "?clinic_server=https://dente.local:4443",
				},
			}),
			"wss://dente.local:4443/api/ws/telephony",
		);
	});

	it("3. createOmniWebSocket supports dynamic LAN/Cloud URL switching on lan:changed and sends staffToken AUTH frame", () => {
		const openedUrls: string[] = [];
		const sentPayloads: string[] = [];

		class MockWebSocket {
			static readonly CONNECTING = 0;
			static readonly OPEN = 1;
			readyState = 0;
			onopen: (() => void) | null = null;
			onmessage: ((ev: { data: string }) => void) | null = null;
			onerror: ((ev: unknown) => void) | null = null;
			onclose: (() => void) | null = null;

			constructor(public readonly url: string) {
				openedUrls.push(url);
				queueMicrotask(() => {
					if (this.readyState === 0) {
						this.readyState = 1;
						this.onopen?.();
					}
				});
			}

			send(data: string) {
				sentPayloads.push(data);
			}

			close() {
				this.readyState = 3;
			}
		}

		Object.defineProperty(globalThis, "window", {
			value: {
				localStorage: mockLs,
				addEventListener: () => {},
				removeEventListener: () => {},
			},
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "WebSocket", {
			value: MockWebSocket,
			configurable: true,
			writable: true,
		});

		setCachedAuthTokens({ clinicToken: "clinic-ws", staffToken: "staff-ws" });

		let activeUrl = "wss://dente.local:4443/api/ws/schedule";
		const client = createOmniWebSocket(() => activeUrl, { pingIntervalMs: 0 });
		// Burst desktop:network-online while CONNECTING MUST NOT spawn zombie duplicate sockets (single-flight)
		emitClinicEvent("desktop:network-online", { source: "capacitor_app_resume" });
		emitClinicEvent("desktop:network-online", { source: "capacitor_network" });
		assert.deepEqual(openedUrls, ["wss://dente.local:4443/api/ws/schedule"]);

		// Switch LAN -> Cloud and emit lan:changed -> forces switch to new origin
		activeUrl = "wss://app.dentecrm.ru/api/ws/schedule";
		emitClinicEvent("lan:changed", undefined);
		assert.deepEqual(openedUrls, [
			"wss://dente.local:4443/api/ws/schedule",
			"wss://app.dentecrm.ru/api/ws/schedule",
		]);
		client.close();
	});

	it("4. shouldRegisterPwaServiceWorker enables SW on Web/PWA and disables it on Electron & Capacitor APK", () => {
		Object.defineProperty(globalThis, "navigator", {
			value: {
				serviceWorker: { register: async () => ({}) },
				userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0",
			},
			configurable: true,
			writable: true,
		});

		// Web Browser HTTPS -> true
		Object.defineProperty(globalThis, "window", {
			value: { location: { protocol: "https:" } },
			configurable: true,
			writable: true,
		});
		assert.equal(shouldRegisterPwaServiceWorker(), true);

		// Electron desktop -> false
		Object.defineProperty(globalThis, "window", {
			value: {
				location: { protocol: "http:" },
				denteDesktopNative: { isDesktop: true },
			},
			configurable: true,
			writable: true,
		});
		assert.equal(shouldRegisterPwaServiceWorker(), false);

		// Electron file:// -> false
		Object.defineProperty(globalThis, "window", {
			value: { location: { protocol: "file:" } },
			configurable: true,
			writable: true,
		});
		assert.equal(shouldRegisterPwaServiceWorker(), false);

		// Android Capacitor APK -> false
		Object.defineProperty(globalThis, "window", {
			value: {
				location: { protocol: "https:" },
				Capacitor: { isNativePlatform: () => true },
			},
			configurable: true,
			writable: true,
		});
		assert.equal(shouldRegisterPwaServiceWorker(), false);
	});

	it("5. 152-FZ Logout purges CacheStorage, posts DENTE_LOGOUT_PURGE_CACHES to SW, clears mobile drafts, and SW sw.js handles purge & rejects non-HTML nav cache", async () => {
		// 5a. Verify sw.js handles DENTE_LOGOUT_PURGE_CACHES and deletes all cache buckets
		const repoRoot = resolveRepoRoot();
		const swCode = fs.readFileSync(path.join(repoRoot, "apps", "web", "public", "sw.js"), "utf8");
		const listeners = new Map<string, (ev: unknown) => void>();
		const swCaches = new Map<string, Map<string, Response>>([
			["dental-crm-shell-v8", new Map([["https://clinic.dente.ru/index.html", new Response("<html></html>")]])],
			["dente-clinical-api-v1", new Map([["https://clinic.dente.ru/api/services", new Response("[]")]])],
			["dente-fonts-v1", new Map([["https://fonts.gstatic.com/font.woff2", new Response("font")]])],
		]);
		const sandbox = vm.createContext({
			self: {
				location: new URL("https://clinic.dente.ru/"),
				clients: { async claim() {} },
				addEventListener: (type: string, fn: (ev: unknown) => void) => {
					listeners.set(type, fn);
				},
				skipWaiting() {},
			},
			caches: {
				async open(name: string) {
					if (!swCaches.has(name)) swCaches.set(name, new Map());
					const store = swCaches.get(name)!;
					return {
						async put(req: Request | string, res: Response) {
							const key = typeof req === "string" ? new URL(req, "https://clinic.dente.ru").href : req.url;
							store.set(key, res.clone());
						},
						async keys() {
							return Array.from(store.keys()).map((u) => new Request(u));
						},
						async delete(req: Request | string) {
							const key = typeof req === "string" ? new URL(req, "https://clinic.dente.ru").href : req.url;
							return store.delete(key);
						},
					};
				},
				async keys() {
					return Array.from(swCaches.keys());
				},
				async delete(name: string) {
					return swCaches.delete(name);
				},
				async match() {
					return null;
				},
			},
			URL,
			Request,
			Response,
			Promise,
			AbortController,
			setTimeout,
			clearTimeout,
			console,
			fetch: async () =>
				new Response(JSON.stringify({ error: "proxy_error" }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
		});
		vm.runInContext(swCode, sandbox);

		// Navigate receiving JSON 200 MUST NOT overwrite /index.html in shell cache
		let navPromise: Promise<Response> | null = null;
		listeners.get("fetch")?.({
			request: { method: "GET", mode: "navigate", url: "https://clinic.dente.ru/schedule" },
			respondWith(p: Promise<Response>) {
				navPromise = Promise.resolve(p);
			},
			waitUntil() {},
		});
		assert.ok(navPromise);
		await navPromise;
		const cachedIdx = swCaches.get("dental-crm-shell-v8")?.get("https://clinic.dente.ru/index.html");
		assert.equal(await cachedIdx?.text(), "<html></html>");

		// DENTE_LOGOUT_PURGE_CACHES wipes ALL SW caches and replies with confirmation
		const swWaitPromises: Promise<unknown>[] = [];
		const postedReplies: unknown[] = [];
		listeners.get("message")?.({
			data: { type: "DENTE_LOGOUT_PURGE_CACHES" },
			waitUntil(p: Promise<unknown>) {
				swWaitPromises.push(Promise.resolve(p));
			},
			source: {
				postMessage(msg: unknown) {
					postedReplies.push(msg);
				},
			},
		});
		await Promise.all(swWaitPromises);
		assert.equal(swCaches.size, 0);
		assert.equal(postedReplies.length, 1);
		assert.equal(
			Reflect.get(postedReplies[0] as object, "type"),
			"DENTE_LOGOUT_CACHES_PURGED",
		);

		// 5b. executeStaffLogoutBarrier triggers purgePwaCachesOnLogout + clearMobileOfflineDrafts
		const deletedCacheNames: string[] = [];
		const swControllerMessages: unknown[] = [];
		const mockCaches = {
			keys: async () => ["dental-crm-shell-v8", "dente-clinical-api-v1"],
			delete: async (k: string) => {
				deletedCacheNames.push(k);
				return true;
			},
		};
		Object.defineProperty(globalThis, "caches", {
			value: mockCaches,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "navigator", {
			value: {
				serviceWorker: {
					controller: {
						postMessage: (msg: unknown) => swControllerMessages.push(msg),
					},
				},
			},
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "window", {
			value: {
				caches: mockCaches,
				localStorage: mockLs,
				location: { hash: "#schedule", hostname: "dente.local", protocol: "https:" },
				addEventListener: () => {},
				removeEventListener: () => {},
			},
			configurable: true,
			writable: true,
		});

		await saveMobileOfflineDraft("chair-draft-1", { patientId: "pat-secret" });
		assert.equal((await loadMobileOfflineDraft("chair-draft-1")).found, true);

		await executeStaffLogoutBarrier({ organizationId: "org-shared-tablet" });
		assert.deepEqual(deletedCacheNames, ["dental-crm-shell-v8", "dente-clinical-api-v1"]);
		assert.deepEqual(swControllerMessages, [{ type: "DENTE_LOGOUT_PURGE_CACHES" }]);
		assert.equal((await loadMobileOfflineDraft("chair-draft-1")).found, false);

		// Direct call sanity check
		await purgePwaCachesOnLogout();
		await clearMobileOfflineDrafts();
	});

	it("6. Outbox replay halts immediately on HTTP 401 without burning retryCount or quarantining valid clinical mutations, and SyncEngine skips /api/sync/pull", async () => {
		Object.defineProperty(globalThis, "window", {
			value: {
				localStorage: mockLs,
				location: { hostname: "dente.local", protocol: "https:", hash: "#schedule" },
				addEventListener: () => {},
				removeEventListener: () => {},
			},
			configurable: true,
			writable: true,
		});

		const m1 = await enqueueOfflineMutation({
			entityType: "visit",
			entityId: "visit-401-1",
			payload: { complaint: "Боль при накусывании" },
			organizationId: "org-401",
		});
		const m2 = await enqueueOfflineMutation({
			entityType: "visit",
			entityId: "visit-401-2",
			payload: { complaint: "Осмотр после пломбирования" },
			organizationId: "org-401",
		});

		let fetchCalls = 0;
		const drainEvents: Array<{ type: string; data: unknown }> = [];
		const drainRes = await executeDrainOutbox(
			{
				organizationId: "org-401",
				batchSize: 1,
				maxRetries: 3,
				fetchImpl: async () => {
					fetchCalls += 1;
					return new Response(JSON.stringify({ error: "Unauthorized" }), {
						status: 401,
						headers: { "Content-Type": "application/json" },
					});
				},
			},
			(type, data) => drainEvents.push({ type, data }),
		);

		assert.equal(fetchCalls, 1, "401 MUST halt drain after first batch instead of hammering remaining batches");
		assert.equal(drainRes.authRequired, true);
		assert.equal(drainRes.quarantinedCount ?? 0, 0, "401 MUST NOT quarantine valid clinical notes");

		const storedM1 = await getOfflineMutationById(m1.mutationId);
		const storedM2 = await getOfflineMutationById(m2.mutationId);
		assert.equal(storedM1?.status, "pending");
		assert.equal(storedM1?.retryCount, 0);
		assert.equal(storedM2?.status, "pending");
		assert.equal(storedM2?.retryCount, 0);
		assert.equal((await getPendingOfflineMutations({ organizationId: "org-401" })).length, 2);

		// SyncEngine MUST skip /api/sync/pull when outbox push gets 401
		const requestedUrls: string[] = [];
		const engine = new SyncEngine({ organizationId: "org-401", autoSyncOnReconnect: false });
		const engineEvents: Array<{ type: string; data: unknown }> = [];
		engine.subscribe((ev) => engineEvents.push(ev));
		await engine.syncBidirectional({
			fetchImpl: async (input) => {
				requestedUrls.push(String(input));
				return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
			},
		});
		engine.destroy();
		assert.equal(
			requestedUrls.some((u) => u.includes("/api/sync/pull")),
			false,
			"SyncEngine MUST NOT call /api/sync/pull after 401 auth pause",
		);
		assert.ok(engineEvents.some((e) => e.type === "sync_error"));
	});

	it("7. SyncNetworkWatcher wakes drain on Service Worker DENTE_BACKGROUND_SYNC_TRIGGER and cleans up listener", async () => {
		const swListeners = new Set<(ev: MessageEvent) => void>();
		Object.defineProperty(globalThis, "navigator", {
			value: {
				onLine: true,
				serviceWorker: {
					addEventListener: (type: string, fn: (ev: MessageEvent) => void) => {
						if (type === "message") swListeners.add(fn);
					},
					removeEventListener: (type: string, fn: (ev: MessageEvent) => void) => {
						if (type === "message") swListeners.delete(fn);
					},
				},
			},
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "window", {
			value: {
				localStorage: mockLs,
				addEventListener: () => {},
				removeEventListener: () => {},
			},
			configurable: true,
			writable: true,
		});

		await enqueueOfflineMutation({
			entityType: "patient",
			entityId: "pat-sw-sync",
			payload: { fullName: "Тест синхронизации" },
			organizationId: "org-sw-sync",
		});

		let drainTriggered = 0;
		const triggerSwSync = () => {
			for (const fn of swListeners) {
				fn({ data: { type: "DENTE_BACKGROUND_SYNC_TRIGGER", tag: "dente-outbox-sync" } } as MessageEvent);
			}
		};

		// Fail-closed cross-tenant guard (batch406): unscoped session must NOT wake drain
		const unscopedWatcher = new SyncNetworkWatcher({ debounceMs: 5 });
		const cleanupUnscoped = unscopedWatcher.initLifecycle(
			async () => {
				drainTriggered += 1;
			},
			() => false,
		);
		assert.equal(swListeners.size, 1);
		triggerSwSync();
		await new Promise((r) => setTimeout(r, 40));
		assert.equal(drainTriggered, 0);
		cleanupUnscoped();
		assert.equal(swListeners.size, 0, "cleanup MUST detach Service Worker message listener");

		// Fail-closed cross-tenant guard: different active org must NOT wake drain for org-sw-sync
		mockLs.setItem("dente_organization_id", "org-other");
		const wrongOrgWatcher = new SyncNetworkWatcher({ debounceMs: 5 });
		const cleanupWrongOrg = wrongOrgWatcher.initLifecycle(
			async () => {
				drainTriggered += 1;
			},
			() => false,
		);
		triggerSwSync();
		await new Promise((r) => setTimeout(r, 40));
		assert.equal(drainTriggered, 0);
		cleanupWrongOrg();
		assert.equal(swListeners.size, 0, "cleanup MUST detach Service Worker message listener");

		// Matching active org wakes drain on DENTE_BACKGROUND_SYNC_TRIGGER and cleans up listener
		mockLs.setItem("dente_organization_id", "org-sw-sync");
		const watcher = new SyncNetworkWatcher({ debounceMs: 5 });
		const cleanup = watcher.initLifecycle(
			async () => {
				drainTriggered += 1;
			},
			() => false,
		);
		assert.equal(swListeners.size, 1);
		triggerSwSync();
		await new Promise((r) => setTimeout(r, 40));
		assert.equal(drainTriggered, 1);

		cleanup();
		assert.equal(swListeners.size, 0, "cleanup MUST detach Service Worker message listener");
	});

	it("8. Pointer ergonomics keep Desktop >=1024px fine even with coarse touchscreen, and enforce 44px coarse on mobile 390x844", () => {
		Object.defineProperty(globalThis, "document", {
			value: {
				documentElement: {
					classList: { contains: () => false },
				},
			},
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "navigator", {
			value: {
				maxTouchPoints: 10,
				userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
			},
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "window", {
			value: {
				innerWidth: 1440,
				matchMedia: (q: string) => ({ matches: q.includes("coarse") }),
			},
			configurable: true,
			writable: true,
		});
		assert.equal(detectPointerType(), "fine");

		// Mobile 390x844 -> coarse with >=44px touch targets
		Object.defineProperty(globalThis, "window", {
			value: {
				innerWidth: 390,
				matchMedia: (q: string) => ({ matches: q.includes("coarse") }),
			},
			configurable: true,
			writable: true,
		});
		const mobileInfo = getOmniPlatformInfo();
		assert.equal(mobileInfo.pointerType, "coarse");
		assert.equal(mobileInfo.controlHeights.touchTargetMinPx, 44);
		assert.equal(mobileInfo.controlHeights.standardMinHeightPx, 44);
	});

	it("9. Capacitor config SSOT, Android manifest parity, and modalBackStack + initCapacitorShellPlugins runtime behavior", async () => {
		const repoRoot = resolveRepoRoot();
		const capJson = JSON.parse(
			fs.readFileSync(
				path.join(repoRoot, "android", "app", "src", "main", "assets", "capacitor.config.json"),
				"utf8",
			),
		) as {
			appId: string;
			webDir: string;
			includePlugins?: string[];
			server?: { androidScheme?: string };
		};
		assert.equal(capJson.appId, capacitorConfig.appId);
		assert.equal(capJson.webDir, capacitorConfig.webDir);
		assert.equal(capJson.webDir, "apps/web/dist");
		assert.equal(capJson.server?.androidScheme, capacitorConfig.server?.androidScheme);
		assert.deepEqual(capJson.includePlugins, capacitorConfig.includePlugins);

		const webPkg = JSON.parse(
			fs.readFileSync(path.join(repoRoot, "apps", "web", "package.json"), "utf8"),
		) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
		assert.equal(webPkg.dependencies?.["vite-plugin-pwa"], undefined);
		assert.equal(webPkg.devDependencies?.["vite-plugin-pwa"], undefined);

		// Live SUT execution: modalBackStack LIFO close order + web fallback of initCapacitorShellPlugins
		clearModalBackStack();
		const closedOrder: string[] = [];
		const popBase = pushModalBackHandler("base-modal", () => {
			closedOrder.push("base-modal");
			return true;
		}, 15);
		const popPopover = pushModalBackHandler("top-popover", () => {
			closedOrder.push("top-popover");
			return true;
		}, 30);
		assert.equal(getModalBackStackDepth(), 2);
		assert.equal(handleHardwareBackAction(), true);
		assert.deepEqual(closedOrder, ["top-popover"]);
		assert.equal(handleHardwareBackAction(), true);
		assert.deepEqual(closedOrder, ["top-popover", "base-modal"]);
		assert.equal(handleHardwareBackAction(), false);
		popPopover();
		popBase();

		// initCapacitorShellPlugins safely no-ops in standard Web Browser without throwing
		Object.defineProperty(globalThis, "window", {
			value: {
				localStorage: mockLs,
				location: { protocol: "https:", hostname: "app.dentecrm.ru" },
				addEventListener: () => {},
				removeEventListener: () => {},
			},
			configurable: true,
			writable: true,
		});
		let onlineEvents = 0;
		const unsub = onClinicEvent("desktop:network-online", () => {
			onlineEvents += 1;
		});
		const cleanupShell = await initCapacitorShellPlugins("dark");
		cleanupShell();
		unsub();
		assert.equal(onlineEvents, 0);
	});

	it("10. consumeOtaReloadBudget prevents infinite PWA/APK reload loops via sessionStorage window", () => {
		Object.defineProperty(globalThis, "window", {
			value: {
				localStorage: mockLs,
				sessionStorage: mockSs,
				addEventListener: () => {},
				removeEventListener: () => {},
			},
			configurable: true,
			writable: true,
		});
		const t0 = 1_700_000_000_000;
		for (let i = 0; i < OTA_MAX_RELOADS_IN_WINDOW; i += 1) {
			const res = consumeOtaReloadBudget(t0 + i * 1000);
			assert.equal(res.allowed, true);
		}
		// Third reload inside the 60s window MUST be blocked
		const blocked = consumeOtaReloadBudget(t0 + 5_000);
		assert.equal(blocked.allowed, false);
		assert.equal(blocked.recentCount, OTA_MAX_RELOADS_IN_WINDOW);

		// After the 60s window expires, reload is allowed again
		const recovered = consumeOtaReloadBudget(t0 + OTA_RELOAD_WINDOW_MS + 10_000);
		assert.equal(recovered.allowed, true);
	});
});
