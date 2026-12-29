import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import {
	detectClinicNetworkMode,
} from "../environmentDetector";
import {
	exportOfflineDraftsSnapshot,
	requestPersistentStorageGuard,
	resolveSwCacheStrategy,
} from "../pwaServiceWorkerManager";
import {
	exportMobileOfflineDraftsJson,
	loadMobileOfflineDraft,
	removeMobileOfflineDraft,
	saveMobileOfflineDraft,
} from "../../../native/mobile/offlineStorageBridge";
import { parseGs1DataMatrix } from "../../../native/mobile/gs1Scanner";

describe("OmniPlatform Mobile, PWA Offline Survivability & GS1 Guard (6G)", () => {
	beforeEach(() => {
		if (typeof globalThis.localStorage === "undefined") {
			const store = new Map<string, string>();
			Object.defineProperty(globalThis, "localStorage", {
				value: {
					get length() {
						return store.size;
					},
					key: (index: number) => Array.from(store.keys())[index] ?? null,
					getItem: (k: string) => store.get(k) ?? null,
					setItem: (k: string, v: string) => {
						store.set(k, String(v));
					},
					removeItem: (k: string) => {
						store.delete(k);
					},
					clear: () => store.clear(),
				},
				configurable: true,
			});
		} else {
			globalThis.localStorage.clear();
		}
	});

	it("1. resolveSwCacheStrategy separates immutable assets, clinical API, and never caches fiscal/auth mutations", () => {
		assert.equal(resolveSwCacheStrategy("/assets/index-abc123.js", "GET"), "cache_first_immutable_assets");
		assert.equal(resolveSwCacheStrategy("/api/patients?limit=50", "GET"), "network_first_clinical_api");
		assert.equal(resolveSwCacheStrategy("/api/patients", "POST"), "network_only_fiscal_and_auth");
		assert.equal(resolveSwCacheStrategy("/api/fiscal/receipts", "GET"), "network_only_fiscal_and_auth");
		assert.equal(resolveSwCacheStrategy("/api/sync/branch-lease/active", "GET"), "network_only_fiscal_and_auth");
		assert.equal(resolveSwCacheStrategy("/schedule", "GET"), "precache_app_shell");
	});

	it("2. requestPersistentStorageGuard flags iOS Safari 7-day ITP eviction risk and exports local drafts cleanly", async () => {
		const iosSafariBrowser = await requestPersistentStorageGuard({
			userAgent:
				"Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
			standaloneOverride: false,
		});
		assert.equal(iosSafariBrowser.isIosSafari, true);
		assert.equal(iosSafariBrowser.isStandalonePwa, false);
		assert.equal(iosSafariBrowser.isIosSafariItpRisk, true);
		assert.ok(iosSafariBrowser.warningRu?.includes("7 дней"));

		const iosStandalone = await requestPersistentStorageGuard({
			userAgent:
				"Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
			standaloneOverride: true,
		});
		assert.equal(iosStandalone.isIosSafariItpRisk, false);

		globalThis.localStorage.setItem("dente_draft_diary_v1", JSON.stringify({ complaints: "Боль на холодное" }));
		const exported = exportOfflineDraftsSnapshot();
		assert.equal(exported.entryCount, 1);
		assert.ok(exported.entries.dente_draft_diary_v1?.includes("Боль на холодное"));
	});

	it("3. detectClinicNetworkMode switches deterministically between LAN Wi-Fi, 4G/Cloud WAN, and Full Offline", async () => {
		const lanOnline = await detectClinicNetworkMode({
			lanOrigin: "https://dente.local:4443",
			cloudOrigin: "https://app.dentecrm.ru",
			navigatorOnlineOverride: true,
			probeUrlFn: async (origin) => ({
				reachable: origin.includes("dente.local"),
				latencyMs: 6,
			}),
		});
		assert.equal(lanOnline.mode, "lan_wifi");
		assert.equal(lanOnline.activeOrigin, "https://dente.local:4443");
		assert.equal(lanOnline.latencyMs, 6);

		const wanFallback = await detectClinicNetworkMode({
			lanOrigin: "https://dente.local:4443",
			cloudOrigin: "https://app.dentecrm.ru",
			navigatorOnlineOverride: true,
			probeUrlFn: async (origin) => ({
				reachable: origin.includes("app.dentecrm.ru"),
				latencyMs: 42,
			}),
		});
		assert.equal(wanFallback.mode, "cloud_wan");
		assert.equal(wanFallback.activeOrigin, "https://app.dentecrm.ru");

		const offline = await detectClinicNetworkMode({
			lanOrigin: "https://dente.local:4443",
			cloudOrigin: "https://app.dentecrm.ru",
			navigatorOnlineOverride: false,
		});
		assert.equal(offline.mode, "offline");
		assert.equal(offline.activeOrigin, null);
	});

	it("4. saveMobileOfflineDraft / loadMobileOfflineDraft / exportMobileOfflineDraftsJson / removeMobileOfflineDraft round-trips cleanly", async () => {
		const saveRes = await saveMobileOfflineDraft("visit-diary-42", {
			patientId: "pat-42",
			diagnosis: "K04.0 Пульпит",
		});
		assert.equal(saveRes.success, true);

		const loaded = await loadMobileOfflineDraft("visit-diary-42");
		assert.equal(loaded.found, true);
		assert.equal((loaded.payload as { diagnosis: string }).diagnosis, "K04.0 Пульпит");

		const exportedRaw = await exportMobileOfflineDraftsJson();
		const exported = JSON.parse(exportedRaw) as { draftCount: number; drafts: Record<string, unknown> };
		assert.equal(exported.draftCount, 1);
		assert.equal(Boolean(exported.drafts["visit-diary-42"]), true);

		await removeMobileOfflineDraft("visit-diary-42");
		const afterRemove = await loadMobileOfflineDraft("visit-diary-42");
		assert.equal(afterRemove.found, false);
	});

	it("5. parseGs1DataMatrix extracts GTIN, serial, crypto key without non-null assertion crashes", () => {
		const sample = "(01)04607009123456(21)ABC1234567(91)EE06(92)SignaturePayload1234";
		const parsed = parseGs1DataMatrix(sample);
		assert.equal(parsed.isValidMdlp, true);
		assert.equal(parsed.gtin, "04607009123456");
		assert.equal(parsed.serialNumber, "ABC1234567");
		assert.equal(parsed.cryptoKey, "EE06");
	});
});
