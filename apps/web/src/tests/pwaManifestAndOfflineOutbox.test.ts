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
