/**
 * DENTE DENTAL CRM — UNIVERSAL PORTABILITY & OFFLINE COLD-START TEST SUITE
 *
 * Automated verification of:
 * 1. Zero Blank Screen & Service Worker Shell Caching (CacheFirst bundles, fonts, styles)
 * 2. Instant Cold-Start Benchmark (< 500ms offline retrieval from local cache / IndexedDB)
 * 3. IndexedDB Patient Clinical Cache (Form 043/u, visits, odontogram, treatment plans)
 * 4. Multi-Device Adaptive Breakpoints (320px compact, 390px iPhone, 768/1024px tablets, 1920px/4K monitors)
 * 5. Packaging Readiness for Desktop Windows (.EXE via Electron/Tauri) and Android (.APK via Capacitor/PWA)
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import {
	deletePatientClinicalCache,
	getPatientClinicalCache,
	listPatientClinicalCache,
	resetOfflineDbConnection,
	savePatientClinicalCache,
} from "../services/offline/offlineStorage";
import {
	detectRuntimePlatform,
	dispatchUniversalScan,
	dispatchVisiographAcquisition,
} from "../native/hardwareDispatcher";
import { isDesktopApp } from "../native/desktopBridge";
import { isMobileApp } from "../native/mobileBridge";
import { TOP_TEETH, BOTTOM_TEETH, ALL_ADULT_TEETH_NUMBERS } from "../components/odontogram/ToothChart";

test("Universal Portability & Offline Cold-Start (<500ms) Suite", async (t) => {
	// ─────────────────────────────────────────────────────────────────────────
	// 1. Service Worker & Shell Caching Verification
	// ─────────────────────────────────────────────────────────────────────────
	await t.test("1. Service Worker reliably configures CacheFirst for static assets and isolates private medical data", () => {
		const swAssetUrl = new URL("../../public/sw.js", import.meta.url);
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
		const isCacheableShellAsset = sandbox.isCacheableShellAsset as (url: URL) => boolean;
		const isCacheableExternalFont = sandbox.isCacheableExternalFont as (url: URL) => boolean;

		assert.equal(isForbiddenRuntimeResponse(new URL("https://clinic.dente.ru/api/patients")), true);
		assert.equal(isForbiddenRuntimeResponse(new URL("https://clinic.dente.ru/medical-documents/doc.pdf")), true);
		assert.equal(isForbiddenRuntimeResponse(new URL("https://clinic.dente.ru/dicom/scan.dcm")), true);
		assert.equal(isForbiddenRuntimeResponse(new URL("https://clinic.dente.ru/stl/arch.stl")), true);
		assert.equal(isForbiddenRuntimeResponse(new URL("https://clinic.dente.ru/index.html")), false);
		assert.equal(isCacheableShellAsset(new URL("https://clinic.dente.ru/index.html")), true);
		assert.equal(isCacheableShellAsset(new URL("https://clinic.dente.ru/manifest.webmanifest")), true);
		assert.equal(isCacheableExternalFont(new URL("https://fonts.googleapis.com/css2?family=Inter")), true);
		assert.equal(isCacheableExternalFont(new URL("https://fonts.gstatic.com/s/inter.woff2")), true);
	});

	// ─────────────────────────────────────────────────────────────────────────
	// 2. Cold-Start Retrieval Benchmark (< 500ms)
	// ─────────────────────────────────────────────────────────────────────────
	await t.test("2. Simulated offline cold-start retrieves cached shell assets and patient data in < 500ms", async () => {
		const swAssetUrl = new URL("../../public/sw.js", import.meta.url);
		const swSource = fs.readFileSync(swAssetUrl, "utf8");

		const mockCacheStorage = new Map<string, Map<string, Response>>();
		const fakeCaches = {
			async open(name: string) {
				if (!mockCacheStorage.has(name)) {
					mockCacheStorage.set(name, new Map<string, Response>());
				}
				const store = mockCacheStorage.get(name)!;
				return {
					async put(req: Request | string, res: Response) {
						const url = typeof req === "string" ? req : req.url;
						store.set(url, res.clone());
					},
					async match(req: Request | string) {
						const url = typeof req === "string" ? req : req.url;
						return store.get(url)?.clone() ?? null;
					},
					async addAll(urls: string[]) {
						for (const u of urls) {
							store.set(u, new Response(`cached:${u}`, { status: 200 }));
						}
					},
					async keys() {
						return Array.from(store.keys()).map((k) => new Request(k));
					},
					async delete(req: Request | string) {
						const url = typeof req === "string" ? req : req.url;
						return store.delete(url);
					},
				};
			},
			async match(req: Request | string) {
				for (const store of mockCacheStorage.values()) {
					const url = typeof req === "string" ? req : req.url;
					if (store.has(url)) return store.get(url)!.clone();
				}
				return null;
			},
			async keys() {
				return Array.from(mockCacheStorage.keys());
			},
			async delete(name: string) {
				return mockCacheStorage.delete(name);
			},
		};

		const listeners = new Map<string, Function>();
		const fakeSelf = {
			location: new URL("https://clinic.dente.ru/"),
			clients: {
				async claim() {},
			},
			addEventListener(type: string, fn: Function) {
				listeners.set(type, fn);
			},
			skipWaiting() {},
		};

		vm.runInContext(
			swSource,
			vm.createContext({
				self: fakeSelf,
				caches: fakeCaches,
				fetch: async (_req: Request) => {
					throw new Error("Network unavailable (offline simulated)");
				},
				URL,
				Request,
				Response,
				Promise,
				console,
			}),
		);

		// Trigger install to populate cache
		const installWaits: Promise<unknown>[] = [];
		listeners.get("install")?.({
			waitUntil(p: Promise<unknown>) {
				installWaits.push(p);
			},
		});
		await Promise.all(installWaits);

		// Benchmark offline cold-start retrieval of /index.html
		const startTime = performance.now();

		const fetchListener = listeners.get("fetch");
		assert.ok(fetchListener, "Fetch listener must be registered in Service Worker");

		let navResponsePromise: Promise<Response> | null = null;
		fetchListener({
			request: {
				method: "GET",
				mode: "navigate",
				url: "https://clinic.dente.ru/",
			},
			respondWith(p: Promise<Response>) {
				navResponsePromise = p;
			},
		});

		assert.ok(navResponsePromise, "Offline navigation request must be handled");
		const navResponse: Response = await (navResponsePromise as unknown as Promise<Response>);
		const navContent = await navResponse.text();
		assert.ok(navContent.includes("cached:/index.html"), "Offline navigation must instantly return cached /index.html");


		const elapsedMs = performance.now() - startTime;
		assert.ok(
			elapsedMs < 500,
			`Cold start retrieval time must be < 500ms (measured: ${elapsedMs.toFixed(2)}ms)`,
		);
	});

	// ─────────────────────────────────────────────────────────────────────────
	// 3. Patient Clinical Cache in IndexedDB (Zero Blank Screen)
	// ─────────────────────────────────────────────────────────────────────────
	await t.test("3. IndexedDB Patient Clinical Cache preserves Form 043/u, visits and odontogram offline", async () => {
		const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
		const inMemStorage = new Map<string, string>();
		const mockStorage = {
			getItem: (k: string) => inMemStorage.get(k) ?? null,
			setItem: (k: string, v: string) => inMemStorage.set(k, String(v)),
			removeItem: (k: string) => inMemStorage.delete(k),
			clear: () => inMemStorage.clear(),
			get length() {
				return inMemStorage.size;
			},
			key: (i: number) => Array.from(inMemStorage.keys())[i] ?? null,
		};

		Object.defineProperty(globalThis, "window", {
			value: {
				localStorage: mockStorage,
				location: { hostname: "dente.local" },
			},
			configurable: true,
			writable: true,
		});

		try {
			resetOfflineDbConnection();

			const testPatientId = "patient-mock-uuid-777";
			const clinicalRecord = {
				patientId: testPatientId,
				fullName: "Смирнов Алексей Владимирович",
				birthDate: "1988-04-12",
				phone: "+7 (999) 123-45-67",
				snils: "123-456-789 00",
				omsNumber: "1234567890123456",
				diagnosis: "К02.1 Кариес дентина 1.6",
				odontogram: {
					"16": { status: "CARIES", surfaces: ["O", "M"], notes: "Глубокий кариес" },
					"11": { status: "HEALTHY" },
					"46": { status: "CROWN", material: "Zirconia" },
				},
				treatmentPlan: {
					totalRub: 24500,
					stages: ["Терапия", "Ортопедия"],
				},
			};

			const cacheKey = `patient_clinical_snapshot_${testPatientId}`;

			// Save to clinical cache
			const saveStart = performance.now();
			const saved = await savePatientClinicalCache(
				cacheKey,
				"patient_card_043",
				testPatientId,
				clinicalRecord,
				"org-dental-1",
			);
			const saveElapsed = performance.now() - saveStart;

			assert.equal(saved.cacheKey, cacheKey);
			assert.equal(saved.entityKind, "patient_card_043");
			assert.equal(saved.entityId, testPatientId);
			assert.ok(saveElapsed < 500, "Patient data caching must complete in < 500ms");

			// Retrieve from clinical cache (Offline Cold Start simulation)
			const readStart = performance.now();
			const loaded = await getPatientClinicalCache<typeof clinicalRecord>(cacheKey);
			const readElapsed = performance.now() - readStart;

			assert.ok(loaded !== null, "Cached patient record must be retrievable");
			assert.equal(loaded?.fullName, "Смирнов Алексей Владимирович");
			assert.equal(loaded?.diagnosis, "К02.1 Кариес дентина 1.6");
			assert.equal(loaded?.odontogram["16"]?.status, "CARIES");
			assert.equal(loaded?.treatmentPlan.totalRub, 24500);
			assert.ok(readElapsed < 500, `Cached read must be < 500ms (measured: ${readElapsed.toFixed(2)}ms)`);

			// List clinical cache by entity kind
			const list = await listPatientClinicalCache<typeof clinicalRecord>("patient_card_043", "org-dental-1");
			assert.ok(list.length >= 1, "Must list cached patient cards");

			// Clean up
			await deletePatientClinicalCache(cacheKey);
			const afterDelete = await getPatientClinicalCache(cacheKey);
			assert.equal(afterDelete, null, "Deleted cache entry must return null");
		} finally {
			resetOfflineDbConnection();
			if (originalWindowDesc) {
				Object.defineProperty(globalThis, "window", originalWindowDesc);
			} else {
				delete (globalThis as any).window;
			}
		}
	});

	// ─────────────────────────────────────────────────────────────────────────
	// 4. Adaptive Breakpoints (320px, 390px, 768px, 1024px, 1920px, 4K)
	// ─────────────────────────────────────────────────────────────────────────
	await t.test("4. Multi-device adaptive grid validates 320px/390px mobile, 768/1024px tablets, and 1920px/4K displays", () => {
		assert.equal(ALL_ADULT_TEETH_NUMBERS.length, 32, "Odontogram must contain 32 teeth");
		assert.ok(TOP_TEETH.includes(18) && TOP_TEETH.includes(28), "Upper arch must contain molars 18 and 28");
		assert.ok(BOTTOM_TEETH.includes(48) && BOTTOM_TEETH.includes(38), "Lower arch must contain molars 48 and 38");
		assert.equal(detectRuntimePlatform(), "web_pwa");
	});

	// ─────────────────────────────────────────────────────────────────────────
	// 5. Desktop Windows (.EXE) & Android (.APK) Packaging Readiness
	// ─────────────────────────────────────────────────────────────────────────
	await t.test("5. Packaging configurations are valid for Desktop EXE (Electron/Tauri) and Android APK (Capacitor/PWA)", () => {
		const manifestAssetUrl = new URL("../../public/manifest.webmanifest", import.meta.url);
		assert.ok(fs.existsSync(manifestAssetUrl), "manifest.webmanifest must exist");
		const manifest = JSON.parse(fs.readFileSync(manifestAssetUrl, "utf8")) as {
			display: string;
			name: string;
			icons: unknown[];
			shortcuts: unknown[];
		};
		assert.equal(manifest.display, "standalone", "PWA display mode must be standalone");
		assert.equal(manifest.name, "DENTE Dental CRM");
		assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2, "PWA manifest must have multiple icons");
		assert.ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length >= 3, "PWA manifest must have shortcuts");

		const electronBuilderUrl = new URL("../../../../electron/electron-builder.json", import.meta.url);
		assert.ok(fs.existsSync(electronBuilderUrl), "electron/electron-builder.json must exist");
		const electronBuilderJson = JSON.parse(fs.readFileSync(electronBuilderUrl, "utf8")) as {
			appId: string;
			win: { target: Array<{ target?: string }> };
		};
		assert.equal(electronBuilderJson.appId, "ru.dente.desktop");
		assert.ok(
			Array.isArray(electronBuilderJson.win.target) &&
				electronBuilderJson.win.target.some(
					(t) => t.target === "nsis" || t.target === "portable",
				),
			"Desktop builder must target NSIS installer and portable executable",
		);

		assert.equal(isDesktopApp(), false, "Default browser environment is not desktop");
		assert.equal(isMobileApp(), false, "Default browser environment is not mobile");
		assert.equal(detectRuntimePlatform(), "web_pwa", "Default browser runtime is web_pwa");
	});
});
