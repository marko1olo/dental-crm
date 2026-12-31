/**
 * Batch423 Audit11 F1-11: Native Android offline draft storage MUST use encrypted
 * DenteSecureStorage (never plaintext @capacitor/preferences), migrate legacy plaintext
 * drafts one-shot, fail closed if DenteSecureStorage is unavailable on native, and wipe
 * ALL clinics on shared tablets during logout via global org registry.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	clearMobileOfflineDrafts,
	loadMobileOfflineDraft,
	removeMobileOfflineDraft,
	saveMobileOfflineDraft,
} from "../offlineStorageBridge";
import { clearInMemoryStorageCache, flushPendingStorageWrites } from "../../../lib/safeLocalStorage";

function createMapStorage() {
	const map = new Map<string, string>();
	const storage: Storage = {
		get length() {
			return map.size;
		},
		key: (idx: number) => Array.from(map.keys())[idx] ?? null,
		getItem: (k: string) => map.get(k) ?? null,
		setItem: (k: string, v: string) => {
			map.set(k, String(v));
		},
		removeItem: (k: string) => {
			map.delete(k);
		},
		clear: () => {
			map.clear();
		},
	};
	return { storage, map };
}

describe("Batch423 Audit11 F1-11 — encrypted native offlineStorageBridge & multi-org logout wipe", () => {
	let prevWin: unknown;
	let prevLs: unknown;
	let lsMap: Map<string, string>;
	let secureMap: Map<string, string>;
	let prefsMap: Map<string, string>;

	const installNativeMock = (withSecurePlugin: boolean) => {
		secureMap = new Map<string, string>();
		prefsMap = new Map<string, string>();
		const ls = createMapStorage();
		lsMap = ls.map;
		Reflect.set(globalThis, "localStorage", ls.storage);
		Reflect.set(globalThis, "window", {
			localStorage: ls.storage,
			addEventListener: () => {},
			removeEventListener: () => {},
			Capacitor: {
				isNativePlatform: () => true,
				Plugins: {
					...(withSecurePlugin
						? {
								DenteSecureStorage: {
									get: async ({ key }: { key: string }) => ({ value: secureMap.get(key) ?? null }),
									set: async ({ key, value }: { key: string; value: string }) => {
										secureMap.set(key, value);
									},
									remove: async ({ key }: { key: string }) => {
										secureMap.delete(key);
									},
								},
							}
						: {}),
					Preferences: {
						get: async ({ key }: { key: string }) => ({ value: prefsMap.get(key) ?? null }),
						set: async ({ key, value }: { key: string; value: string }) => {
							prefsMap.set(key, value);
						},
						remove: async ({ key }: { key: string }) => {
							prefsMap.delete(key);
						},
					},
				},
			},
		});
		clearInMemoryStorageCache();
	};

	beforeEach(() => {
		prevWin = Reflect.get(globalThis, "window");
		prevLs = Reflect.get(globalThis, "localStorage");
	});

	afterEach(() => {
		flushPendingStorageWrites();
		clearInMemoryStorageCache();
		if (prevWin !== undefined) Reflect.set(globalThis, "window", prevWin);
		else Reflect.deleteProperty(globalThis, "window");
		if (prevLs !== undefined) Reflect.set(globalThis, "localStorage", prevLs);
		else Reflect.deleteProperty(globalThis, "localStorage");
	});

	it("stores drafts in DenteSecureStorage only, fails closed without it, migrates legacy Preferences one-shot, and wipes ALL orgs on logout", async () => {
		installNativeMock(true);
		const makeStore = (map: Map<string, string>) => ({
			get: async ({ key }: { key: string }) => ({ value: map.get(key) ?? null }),
			set: async ({ key, value }: { key: string; value: string }) => {
				map.set(key, value);
			},
			remove: async ({ key }: { key: string }) => {
				map.delete(key);
			},
		});
		const secureStore = makeStore(secureMap);
		const legacyPrefs = makeStore(prefsMap);
		const nativeDeps = { forceNative: true, secureStore, legacyPrefs };

		// Fail-closed: native write without DenteSecureStorage MUST refuse plaintext Preferences & localStorage
		const refused = await saveMobileOfflineDraft("visit-fail", { note: "Секрет" }, "org-fail", {
			forceNative: true,
			secureStore: null,
			legacyPrefs,
		});
		assert.equal(refused.success, false);
		assert.equal(refused.storage, "secure_storage");
		assert.equal(prefsMap.size, 0);
		assert.equal(lsMap.size, 0);

		// Encrypted write for two separate clinics + purge of stale legacy plaintext copy
		prefsMap.set(
			"dente_mobile_draft_visit-1:org-alpha",
			JSON.stringify({ draftKey: "visit-1", updatedAtIso: "2026-12-31T00:00:00.000Z", payload: { note: "Старый открытый" } }),
		);
		const savedA = await saveMobileOfflineDraft("visit-1", { note: "Секрет А" }, "org-alpha", nativeDeps);
		const savedB = await saveMobileOfflineDraft("visit-2", { note: "Секрет Б" }, "org-beta", nativeDeps);
		assert.equal(savedA.success, true);
		assert.equal(savedA.storage, "secure_storage");
		assert.equal(savedB.success, true);
		assert.equal(savedB.storage, "secure_storage");
		assert.equal(prefsMap.has("dente_mobile_draft_visit-1:org-alpha"), false);
		assert.equal(lsMap.has("dente_mobile_draft_visit-1:org-alpha"), false);

		// One-shot migration from legacy plaintext Preferences -> DenteSecureStorage
		prefsMap.set(
			"dente_mobile_draft_visit-legacy:org-gamma",
			JSON.stringify({ draftKey: "visit-legacy", updatedAtIso: "2026-12-31T00:00:00.000Z", payload: { note: "Миграция В" } }),
		);
		const migrated = await loadMobileOfflineDraft("visit-legacy", "org-gamma", nativeDeps);
		assert.equal(migrated.found, true);
		assert.deepEqual(migrated.payload, { note: "Миграция В" });
		assert.equal(prefsMap.has("dente_mobile_draft_visit-legacy:org-gamma"), false);
		assert.equal(secureMap.has("dente_mobile_draft_visit-legacy:org-gamma"), true);

		assert.deepEqual((await loadMobileOfflineDraft("visit-1", "org-alpha", nativeDeps)).payload, { note: "Секрет А" });
		assert.deepEqual((await loadMobileOfflineDraft("visit-2", "org-beta", nativeDeps)).payload, { note: "Секрет Б" });

		await removeMobileOfflineDraft("visit-1", "org-alpha", nativeDeps);
		assert.equal((await loadMobileOfflineDraft("visit-1", "org-alpha", nativeDeps)).found, false);

		// Calling clearMobileOfflineDrafts with explicitOrgId="org-alpha" MUST ALSO wipe "org-beta" AND "org-gamma"!
		await clearMobileOfflineDrafts("org-alpha", nativeDeps);
		assert.equal((await loadMobileOfflineDraft("visit-2", "org-beta", nativeDeps)).found, false);
		assert.equal((await loadMobileOfflineDraft("visit-legacy", "org-gamma", nativeDeps)).found, false);
		assert.equal(secureMap.size, 0);
		assert.equal(prefsMap.size, 0);
		assert.equal(lsMap.get("dente_mobile_draft_orgs_v1"), undefined);
	});
});
