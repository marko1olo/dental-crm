import { describe, expect, it, beforeEach } from "vitest";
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
		expect(resolveSwCacheStrategy("/assets/index-abc123.js", "GET")).toBe("cache_first_immutable_assets");
		expect(resolveSwCacheStrategy("/api/patients?limit=50", "GET")).toBe("network_first_clinical_api");
		expect(resolveSwCacheStrategy("/api/patients", "POST")).toBe("network_only_fiscal_and_auth");
		expect(resolveSwCacheStrategy("/api/fiscal/receipts", "GET")).toBe("network_only_fiscal_and_auth");
		expect(resolveSwCacheStrategy("/api/sync/branch-lease/active", "GET")).toBe("network_only_fiscal_and_auth");
		expect(resolveSwCacheStrategy("/schedule", "GET")).toBe("precache_app_shell");
	});

	it("2. requestPersistentStorageGuard flags iOS Safari 7-day ITP eviction risk and exports local drafts cleanly", async () => {
		const iosSafariBrowser = await requestPersistentStorageGuard({
			userAgent:
				"Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
			standaloneOverride: false,
		});
		expect(iosSafariBrowser.isIosSafari).toBe(true);
		expect(iosSafariBrowser.isStandalonePwa).toBe(false);
		expect(iosSafariBrowser.isIosSafariItpRisk).toBe(true);
		expect(iosSafariBrowser.warningRu).toContain("7 дней");

		const iosStandalone = await requestPersistentStorageGuard({
			userAgent:
				"Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
			standaloneOverride: true,
		});
		expect(iosStandalone.isIosSafariItpRisk).toBe(false);

		globalThis.localStorage.setItem("dente_draft_diary_v1", JSON.stringify({ complaints: "Боль на холодное" }));
		const exported = exportOfflineDraftsSnapshot();
		expect(exported.entryCount).toBe(1);
		expect(exported.entries.dente_draft_diary_v1).toContain("Боль на холодное");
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
		expect(lanOnline.mode).toBe("lan_wifi");
		expect(lanOnline.activeOrigin).toBe("https://dente.local:4443");
		expect(lanOnline.latencyMs).toBe(6);

		const wanFallback = await detectClinicNetworkMode({
			lanOrigin: "https://dente.local:4443",
			cloudOrigin: "https://app.dentecrm.ru",
			navigatorOnlineOverride: true,
			probeUrlFn: async (origin) => ({
				reachable: origin.includes("app.dentecrm.ru"),
				latencyMs: 42,
			}),
		});
		expect(wanFallback.mode).toBe("cloud_wan");
		expect(wanFallback.activeOrigin).toBe("https://app.dentecrm.ru");

		const offline = await detectClinicNetworkMode({
			lanOrigin: "https://dente.local:4443",
			cloudOrigin: "https://app.dentecrm.ru",
			navigatorOnlineOverride: false,
		});
		expect(offline.mode).toBe("offline");
		expect(offline.activeOrigin).toBeNull();
	});

	it("4. saveMobileOfflineDraft / loadMobileOfflineDraft / exportMobileOfflineDraftsJson / removeMobileOfflineDraft round-trips cleanly", async () => {
		const saveRes = await saveMobileOfflineDraft("visit-diary-42", {
			patientId: "pat-42",
			diagnosis: "K04.0 Пульпит",
		});
		expect(saveRes.success).toBe(true);

		const loaded = await loadMobileOfflineDraft("visit-diary-42");
		expect(loaded.found).toBe(true);
		expect((loaded.payload as { diagnosis: string }).diagnosis).toBe("K04.0 Пульпит");

		const exportedRaw = await exportMobileOfflineDraftsJson();
		const exported = JSON.parse(exportedRaw) as { draftCount: number; drafts: Record<string, unknown> };
		expect(exported.draftCount).toBe(1);
		expect(Boolean(exported.drafts["visit-diary-42"])).toBe(true);

		await removeMobileOfflineDraft("visit-diary-42");
		const afterRemove = await loadMobileOfflineDraft("visit-diary-42");
		expect(afterRemove.found).toBe(false);
	});

	it("5. parseGs1DataMatrix extracts GTIN, serial, crypto key without non-null assertion crashes", () => {
		const sample = "(01)04607009123456(21)ABC1234567(91)EE06(92)SignaturePayload1234";
		const parsed = parseGs1DataMatrix(sample);
		expect(parsed.isValidMdlp).toBe(true);
		expect(parsed.gtin).toBe("04607009123456");
		expect(parsed.serialNumber).toBe("ABC1234567");
		expect(parsed.cryptoKey).toBe("EE06");
	});
});
