import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import vm from "node:vm";
import {
	deleteOfflineDraft,
	generateMutationUuid,
	loadOfflineDraft,
	nowIsoWithMs,
	resetOfflineDbConnection,
	saveOfflineDraft,
} from "../utils/offlineMutationQueue";

const webPublicDirUrl = new URL("../../public/", import.meta.url);
const manifestAssetUrl = new URL("manifest.webmanifest", webPublicDirUrl);
const swAssetUrl = new URL("sw.js", webPublicDirUrl);

test("PWA Manifest & Offline Mutation Outbox Verification Suite", async (t) => {
	await t.test("PWA Web App Manifest satisfies standalone installability criteria", () => {
		assert.ok(fs.existsSync(manifestAssetUrl), "manifest.webmanifest must exist in public/");

		const manifest = JSON.parse(fs.readFileSync(manifestAssetUrl, "utf8")) as {
			display: string;
			name: string;
			short_name: string;
			start_url: string;
			icons: unknown[];
			shortcuts: Array<{ url: string }>;
		};
		assert.equal(manifest.display, "standalone");
		assert.equal(manifest.name, "DENTE Dental CRM");
		assert.equal(manifest.short_name, "DENTE");
		assert.ok(manifest.start_url);
		assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 1);
		assert.ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length >= 3);

		const shiftShortcut = manifest.shortcuts.find((s) => s.url.includes("shift"));
		assert.ok(shiftShortcut, "Form 043/u shift shortcut must be defined");
	});

	await t.test("Service worker script evaluates in vm and enforces API/DICOM bypass and shell caching", () => {
		assert.ok(fs.existsSync(swAssetUrl), "sw.js must exist in public/");

		const swCode = fs.readFileSync(swAssetUrl, "utf8");
		const sandbox = vm.createContext({
			self: {
				location: new URL("https://clinic.dente.ru/"),
				clients: { async claim() {} },
				addEventListener() {},
				skipWaiting() {},
			},
			caches: {
				async open() {
					return { async addAll() {}, async match() { return null; }, async put() {} };
				},
				async keys() { return []; },
				async delete() { return true; },
				async match() { return null; },
			},
			URL,
			Request,
			Response,
			Promise,
			console,
			fetch: async () => new Response("", { status: 200 }),
		});
		vm.runInContext(swCode, sandbox);

		const isForbiddenRuntimeResponse = sandbox.isForbiddenRuntimeResponse as (url: URL) => boolean;
		const isCacheableExternalFont = sandbox.isCacheableExternalFont as (url: URL) => boolean;
		const isCacheableShellAsset = sandbox.isCacheableShellAsset as (url: URL) => boolean;

		assert.equal(isForbiddenRuntimeResponse(new URL("https://clinic.dente.ru/api/patients")), true);
		assert.equal(isForbiddenRuntimeResponse(new URL("https://clinic.dente.ru/dicom/scan.dcm")), true);
		assert.equal(isForbiddenRuntimeResponse(new URL("https://clinic.dente.ru/stl/arch.stl")), true);
		assert.equal(isForbiddenRuntimeResponse(new URL("https://clinic.dente.ru/index.html")), false);
		assert.equal(isCacheableShellAsset(new URL("https://clinic.dente.ru/index.html")), true);
		assert.equal(isCacheableExternalFont(new URL("https://fonts.gstatic.com/s/inter.woff2")), true);
		assert.equal(isCacheableExternalFont(new URL("https://evil.example.com/font.woff2")), false);
	});

	await t.test("Service worker enforces 4 resolveSwCacheStrategy modes, zero fiscal/auth cache, NetworkFirst references, and versioned activate cleanup", async () => {
		const swCode = fs.readFileSync(swAssetUrl, "utf8");
		const listeners = new Map<string, (ev: unknown) => void>();
		const cacheStores = new Map<string, Map<string, Response>>();
		cacheStores.set("dental-crm-shell-v7", new Map([["https://clinic.dente.ru/old.js", new Response("old")]]));

		const makeCacheHandle = (name: string) => {
			if (!cacheStores.has(name)) cacheStores.set(name, new Map());
			const store = cacheStores.get(name)!;
			return {
				async add(u: string) {
					store.set(new URL(u, "https://clinic.dente.ru").href, new Response(`cached:${u}`, { status: 200 }));
				},
				async addAll(urls: string[]) {
					for (const u of urls) {
						store.set(new URL(u, "https://clinic.dente.ru").href, new Response(`cached:${u}`, { status: 200 }));
					}
				},
				async put(req: Request | string, res: Response) {
					const u = typeof req === "string" ? new URL(req, "https://clinic.dente.ru").href : req.url;
					store.set(u, res.clone());
				},
				async match(req: Request | string) {
					const u = typeof req === "string" ? new URL(req, "https://clinic.dente.ru").href : req.url;
					return store.get(u)?.clone() ?? null;
				},
				async keys() {
					return Array.from(store.keys()).map((u) => new Request(u));
				},
				async delete(req: Request | string) {
					const u = typeof req === "string" ? new URL(req, "https://clinic.dente.ru").href : req.url;
					return store.delete(u);
				},
			};
		};

		let networkOffline = false;
		let fetchCallCount = 0;

		const sandbox = vm.createContext({
			self: {
				location: new URL("https://clinic.dente.ru/"),
				clients: { async claim() {} },
				addEventListener(type: string, fn: (ev: unknown) => void) {
					listeners.set(type, fn);
				},
				skipWaiting() {},
			},
			caches: {
				async open(name: string) {
					return makeCacheHandle(name);
				},
				async keys() {
					return Array.from(cacheStores.keys());
				},
				async delete(name: string) {
					return cacheStores.delete(name);
				},
				async match(req: Request | string) {
					for (const name of cacheStores.keys()) {
						const hit = await makeCacheHandle(name).match(req);
						if (hit) return hit;
					}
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
			fetch: async (req: Request | string) => {
				fetchCallCount += 1;
				if (networkOffline) {
					throw new Error("Network offline");
				}
				const url = typeof req === "string" ? req : req.url;
				if (url.includes("/api/")) {
					return new Response(JSON.stringify({ ok: true, url }), {
						status: 200,
						headers: { "Content-Type": "application/json" },
					});
				}
				return new Response(`net:${url}`, {
					status: 200,
					headers: { "Content-Type": "application/javascript" },
				});
			},
		});
		vm.runInContext(swCode, sandbox);

		const resolveStrategy = sandbox.resolveSwCacheStrategy as (u: string, m?: string) => string;
		assert.equal(resolveStrategy("/api/fiscal/receipts", "GET"), "network_only_fiscal_and_auth");
		assert.equal(resolveStrategy("/api/payments/123", "GET"), "network_only_fiscal_and_auth");
		assert.equal(resolveStrategy("/api/cashbox/shift", "GET"), "network_only_fiscal_and_auth");
		assert.equal(resolveStrategy("/api/auth/me", "GET"), "network_only_fiscal_and_auth");
		assert.equal(resolveStrategy("/api/kkt/status", "GET"), "network_only_fiscal_and_auth");
		assert.equal(resolveStrategy("/api/patients", "POST"), "network_only_fiscal_and_auth");
		assert.equal(resolveStrategy("/api/clinical/804n", "GET"), "network_first_clinical_api");
		assert.equal(resolveStrategy("/assets/index-hash.js", "GET"), "cache_first_immutable_assets");
		assert.equal(resolveStrategy("/schedule", "GET"), "precache_app_shell");

		// Activate purges legacy dental-crm-shell-v7
		const activateWaits: Promise<unknown>[] = [];
		listeners.get("activate")?.({
			waitUntil(p: Promise<unknown>) {
				activateWaits.push(Promise.resolve(p));
			},
		});
		await Promise.all(activateWaits);
		assert.equal(cacheStores.has("dental-crm-shell-v7"), false);

		const dispatchFetch = async (path: string, method = "GET") => {
			let resPromise: Promise<Response> | null = null;
			listeners.get("fetch")?.({
				request: {
					method,
					mode: "same-origin",
					url: new URL(path, "https://clinic.dente.ru").href,
				},
				respondWith(p: Promise<Response>) {
					resPromise = Promise.resolve(p);
				},
				waitUntil() {},
			});
			assert.ok(resPromise);
			return resPromise;
		};

		// Zero cache for fiscal/auth/kkt/payments/cash
		await dispatchFetch("/api/fiscal/receipts");
		await dispatchFetch("/api/payments/tx-1");
		await dispatchFetch("/api/cashbox/shift");
		await dispatchFetch("/api/auth/session");
		await dispatchFetch("/api/kkt/ping");
		await dispatchFetch("/api/services", "POST");
		const apiCacheMap = cacheStores.get("dente-clinical-api-v1");
		assert.equal(apiCacheMap ? apiCacheMap.size : 0, 0);

		// NetworkFirst for safe clinical catalog (/api/clinical/804n) with offline fallback
		const onlineRefRes = await dispatchFetch("/api/clinical/804n");
		assert.equal(onlineRefRes.status, 200);
		await new Promise((r) => setTimeout(r, 10));
		networkOffline = true;
		const offlineRefRes = await dispatchFetch("/api/clinical/804n");
		assert.equal(offlineRefRes.status, 200);
		const offlineRefJson = await offlineRefRes.json() as { ok: boolean };
		assert.equal(offlineRefJson.ok, true);

		// CacheFirst for immutable static bundle
		networkOffline = false;
		const callsBeforeAsset = fetchCallCount;
		await dispatchFetch("/assets/chunk-abc.js");
		await new Promise((r) => setTimeout(r, 10));
		assert.equal(fetchCallCount, callsBeforeAsset + 1);
		await dispatchFetch("/assets/chunk-abc.js");
		assert.equal(fetchCallCount, callsBeforeAsset + 1);
	});

	await t.test("Offline mutation queue generates valid RFC 9562 UUIDv7 and ISO ms timestamps", () => {
		const uuid = generateMutationUuid();
		const timestamp = nowIsoWithMs();

		assert.match(
			uuid,
			/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
			"Generated UUID must be valid RFC 9562 UUIDv7",
		);
		assert.ok(timestamp.includes("T") && timestamp.includes("Z"));
	});


	await t.test("Offline draft save and load workflow preserves 100% text integrity", async () => {
		const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
		const localStorageMap = new Map<string, string>();
		const mockLocalStorage = {
			getItem: (key: string) => localStorageMap.get(key) ?? null,
			setItem: (key: string, val: string) => localStorageMap.set(key, String(val)),
			removeItem: (key: string) => localStorageMap.delete(key),
			clear: () => localStorageMap.clear(),
			get length() {
				return localStorageMap.size;
			},
			key: (i: number) => Array.from(localStorageMap.keys())[i] ?? null,
		};

		Object.defineProperty(globalThis, "window", {
			value: {
				localStorage: mockLocalStorage,
				location: { hostname: "clinic.local" },
			},
			configurable: true,
			writable: true,
		});

		try {
			resetOfflineDbConnection();
			const draftKey = `test_043_soap_${Date.now()}`;
			const soapData = {
				complaints: "Острая ноющая боль в области 4.6 зуба, усиливающаяся от холодного и горячего",
				anamnesis: "Боли появились 2 дня назад. Ранее зуб лечен по поводу кариеса",
				objective: "Зуб 4.6: глубокая кариозная полость на жевательно-медиальной поверхности. Зондирование дна резко болезненно",
				diagnosis: "К04.01 Пульпит острый очаговый",
				treatmentProtocol: "Анестезия инфильтрационная Ubistesin 1.7ml. Препарирование, экстирпация пульпы, медикаментозная обработка NaOCl 3%",
			};

			const saved = await saveOfflineDraft(
				draftKey,
				"DIARY_043_DRAFT",
				"patient-101",
				soapData,
				"org-1",
			);

			assert.equal(saved.draftKey, draftKey);
			assert.equal(saved.entityType, "DIARY_043_DRAFT");
			assert.deepEqual(saved.data, soapData);

			const loaded = await loadOfflineDraft<typeof soapData>(draftKey);
			assert.ok(loaded);
			assert.equal(loaded?.data.complaints, soapData.complaints);
			assert.equal(loaded?.data.diagnosis, soapData.diagnosis);
			assert.equal(loaded?.data.treatmentProtocol, soapData.treatmentProtocol);

			await deleteOfflineDraft(draftKey);
		} finally {
			resetOfflineDbConnection();
			if (originalWindowDesc) {
				Object.defineProperty(globalThis, "window", originalWindowDesc);
			} else {
				delete (globalThis as any).window;
			}
		}
	});
});
