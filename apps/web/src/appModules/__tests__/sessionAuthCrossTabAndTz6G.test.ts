import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
	applyCrossTabBranchSwitchEvent,
	isAllowedLanIpv4,
	parseCachedStaffUser,
	resolveSafeClinicServerUrl,
	resolveSafeLanPairingOrigin,
} from "../useAppSessionAuth";
import {
	CLINICAL_CACHE_STORE_NAME,
	MUTATIONS_STORE_NAME,
} from "../../services/offline/storage/constants";
import {
	clearInMemoryOfflineStorage,
	inMemoryClinicalCacheMap,
} from "../../services/offline/storage/idbMemory";
import { resetOfflineDbConnection } from "../../services/offline/offlineStorage";
import { useClinicShellStore } from "../../store/useClinicShellStore";
import { useAppStore } from "../../store/appStore";
import { formatRuDateShort } from "../../components/odontogram/toothHistoryConnectionsCards";
import { computeQuickBookingSlots } from "../../components/telephony/IncomingCallQuickBooking";
import { executeStaffLogoutBarrier } from "../../lib/chairsideSessionBarrier";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
} from "../../lib/safeLocalStorage";
import {
	broadcastAuthLogout,
	broadcastBranchSwitched,
	broadcastStaffSwitched,
	LOCAL_STORAGE_CROSS_TAB_KEY,
	onCrossTabAuthLogout,
	onCrossTabBranchSwitched,
	onCrossTabStaffSwitched,
	resetCrossTabSyncForTesting,
} from "../../services/storage/crossTabSync";
import { useVisitStore } from "../../store/visit/visitStoreCore";
import { detectBrowserClinicTimezone } from "../../utils/browserTimezone";
import { visitSaveReceiptText } from "../../appHelpers/appointmentHelpers";

interface MockStorageEvent {
	type?: string;
	key?: string;
	newValue?: string | null;
}

const localStorageMap = new Map<string, string>();
const windowEventListeners = new Map<string, Set<(e: MockStorageEvent) => void>>();

const mockLocalStorage: Storage = {
	get length() {
		return localStorageMap.size;
	},
	clear() {
		localStorageMap.clear();
	},
	getItem(key: string) {
		return localStorageMap.get(key) ?? null;
	},
	key(index: number) {
		return Array.from(localStorageMap.keys())[index] ?? null;
	},
	removeItem(key: string) {
		localStorageMap.delete(key);
	},
	setItem(key: string, value: string) {
		localStorageMap.set(key, String(value));
	},
};

const mockWindow = {
	localStorage: mockLocalStorage,
	location: { hash: "#schedule", pathname: "/", search: "" },
	history: { replaceState: () => {} },
	addEventListener: (type: string, listener: (e: MockStorageEvent) => void) => {
		if (!windowEventListeners.has(type)) {
			windowEventListeners.set(type, new Set());
		}
		windowEventListeners.get(type)?.add(listener);
	},
	removeEventListener: (type: string, listener: (e: MockStorageEvent) => void) => {
		windowEventListeners.get(type)?.delete(listener);
	},
	dispatchEvent: (e: MockStorageEvent) => {
		const listeners = e.type ? windowEventListeners.get(e.type) : undefined;
		if (listeners) {
			for (const l of listeners) {
				l(e);
			}
		}
		return true;
	},
};

function setGlobalProperty(key: PropertyKey, value: unknown): void {
	Object.defineProperty(globalThis, key, {
		value,
		configurable: true,
		writable: true,
	});
}

function fireStorageEvent(rawPayload: unknown): void {
	const listeners = windowEventListeners.get("storage");
	assert.ok(listeners && listeners.size > 0, "Storage listener must be registered");
	for (const listener of listeners) {
		listener({
			key: LOCAL_STORAGE_CROSS_TAB_KEY,
			newValue: JSON.stringify(rawPayload),
		});
	}
}

describe("08Y: useAppSessionAuth LAN guard, cross-tab auth/branch sync, TZ autodetect, and Samara fallback removal", () => {
	beforeEach(() => {
		localStorageMap.clear();
		windowEventListeners.clear();
		setGlobalProperty("window", mockWindow);
		setGlobalProperty("localStorage", mockLocalStorage);
		resetInMemoryAuthTokens();
		resetCrossTabSyncForTesting();
	});

	afterEach(() => {
		resetInMemoryAuthTokens();
		resetCrossTabSyncForTesting();
	});

	test("isAllowedLanIpv4 and resolveSafeLanPairingOrigin accept only private RFC1918/loopback IPv4 and valid ports", () => {
		assert.equal(isAllowedLanIpv4("127.0.0.1"), true);
		assert.equal(isAllowedLanIpv4("10.0.0.5"), true);
		assert.equal(isAllowedLanIpv4("172.16.0.1"), true);
		assert.equal(isAllowedLanIpv4("172.31.255.254"), true);
		assert.equal(isAllowedLanIpv4("192.168.1.42"), true);

		assert.equal(isAllowedLanIpv4("8.8.8.8"), false);
		assert.equal(isAllowedLanIpv4("1.1.1.1"), false);
		assert.equal(isAllowedLanIpv4("169.254.169.254"), false);
		assert.equal(isAllowedLanIpv4("169.254.1.2"), false);
		assert.equal(isAllowedLanIpv4("127.0.0.1.evil.com"), false);
		assert.equal(isAllowedLanIpv4("100.64.0.1"), false);
		assert.equal(isAllowedLanIpv4("172.32.0.1"), false);
		assert.equal(isAllowedLanIpv4("0.0.0.0"), false);
		assert.equal(isAllowedLanIpv4("192.168.1.999"), false);
		assert.equal(isAllowedLanIpv4("999.168.1.1"), false);
		assert.equal(isAllowedLanIpv4("010.0.0.1"), false);
		assert.equal(isAllowedLanIpv4("evil.com"), false);

		assert.equal(resolveSafeLanPairingOrigin("192.168.1.50", "4100"), "http://192.168.1.50:4100");
		assert.equal(resolveSafeLanPairingOrigin("127.0.0.1", ""), "http://127.0.0.1:4100");
		assert.equal(resolveSafeLanPairingOrigin("10.20.30.40", "4443"), "http://10.20.30.40:4443");

		assert.equal(resolveSafeLanPairingOrigin("169.254.169.254", "80"), null);
		assert.equal(resolveSafeLanPairingOrigin("127.0.0.1.evil.com", "4100"), null);
		assert.equal(resolveSafeLanPairingOrigin("192.168.1.999", "4100"), null);
		assert.equal(resolveSafeLanPairingOrigin("8.8.8.8", "4100"), null);
		assert.equal(resolveSafeLanPairingOrigin("evil.com", "4100"), null);
		assert.equal(resolveSafeLanPairingOrigin("192.168.1.50", "0"), null);
		assert.equal(resolveSafeLanPairingOrigin("192.168.1.50", "65536"), null);
		assert.equal(resolveSafeLanPairingOrigin("192.168.1.50", "abc"), null);
		assert.equal(resolveSafeLanPairingOrigin("192.168.1.50", "80@evil.com"), null);
		assert.equal(resolveSafeLanPairingOrigin("192.168.1.50", "-1"), null);
	});

	test("resolveSafeClinicServerUrl rejects external http and credentialed URLs", () => {
		assert.equal(resolveSafeClinicServerUrl("https://clinic.dentecrm.ru/api"), "https://clinic.dentecrm.ru");
		assert.equal(resolveSafeClinicServerUrl("http://localhost:4100/"), "http://localhost:4100");
		assert.equal(resolveSafeClinicServerUrl("http://192.168.1.15:4100/"), "http://192.168.1.15:4100");

		assert.equal(resolveSafeClinicServerUrl("http://evil.com:4100"), null);
		assert.equal(resolveSafeClinicServerUrl("http://8.8.8.8:4100"), null);
		assert.equal(resolveSafeClinicServerUrl("javascript:alert(1)"), null);
		assert.equal(resolveSafeClinicServerUrl("https://user:pass@clinic.dentecrm.ru"), null);
	});

	test("parseCachedStaffUser validates shape and role strictly without blind cast", () => {
		assert.equal(parseCachedStaffUser(null), null);
		assert.equal(parseCachedStaffUser({ id: "", role: "doctor" }), null);
		assert.equal(parseCachedStaffUser({ id: "u-1", role: "super_hacker" }), null);

		const parsed = parseCachedStaffUser({
			id: "01950000-0000-7000-8000-000000000001",
			fullName: "Врач Тестовый",
			role: "doctor",
			organizationId: "01950000-0000-7000-8000-000000000002",
		});
		assert.ok(parsed);
		assert.equal(parsed.id, "01950000-0000-7000-8000-000000000001");
		assert.equal(parsed.role, "doctor");
		assert.equal(parsed.fullName, "Врач Тестовый");
	});

	test("crossTabSync emits UUIDv7 eventIds, validates auth/staff/branch payloads, and drops malformed events", () => {
		const logouts: string[] = [];
		const switches: Array<string | null | undefined> = [];
		const branches: Array<string | null> = [];

		const offLogout = onCrossTabAuthLogout((p) => logouts.push(p.reason));
		const offSwitch = onCrossTabStaffSwitched((p) => switches.push(p.nextUserId));
		const offBranch = onCrossTabBranchSwitched((p) => branches.push(p.branchId));

		const ownLogout = broadcastAuthLogout({
			reason: "clinic_logout",
			organizationId: "org-1",
			updatedAt: new Date().toISOString(),
		});
		assert.match(
			ownLogout.eventId,
			/^cte-\d+-[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
		);
		const ownSwitch = broadcastStaffSwitched({
			nextUserId: "u-1",
			nextRole: "doctor",
			updatedAt: new Date().toISOString(),
		});
		const ownBranch = broadcastBranchSwitched({
			branchId: "br-1",
			prevBranchId: null,
			updatedAt: new Date().toISOString(),
		});
		assert.equal(ownSwitch.type, "staff_switched");
		assert.equal(ownBranch.type, "branch_switched");
		assert.equal(logouts.length, 0);
		assert.equal(switches.length, 0);
		assert.equal(branches.length, 0);

		// Malformed envelope and invalid auth_logout reason MUST be dropped
		fireStorageEvent({ nope: true });
		fireStorageEvent({
			eventId: "bad-reason-1",
			type: "auth_logout",
			sourceTabId: "other-tab",
			timestamp: Date.now(),
			payload: { reason: "hacked", updatedAt: new Date().toISOString(), sourceTabId: "other-tab" },
		});
		assert.equal(logouts.length, 0);

		// Valid remote events pass through
		fireStorageEvent({
			eventId: "remote-logout-1",
			type: "auth_logout",
			sourceTabId: "other-tab",
			timestamp: Date.now(),
			payload: {
				reason: "staff_lock",
				organizationId: "org-1",
				updatedAt: new Date().toISOString(),
				sourceTabId: "other-tab",
			},
		});
		fireStorageEvent({
			eventId: "remote-switch-1",
			type: "staff_switched",
			sourceTabId: "other-tab",
			timestamp: Date.now(),
			payload: {
				nextUserId: "doctor-2",
				nextRole: "doctor",
				updatedAt: new Date().toISOString(),
				sourceTabId: "other-tab",
			},
		});
		fireStorageEvent({
			eventId: "remote-branch-1",
			type: "branch_switched",
			sourceTabId: "other-tab",
			timestamp: Date.now(),
			payload: {
				branchId: "branch-b",
				prevBranchId: "branch-a",
				updatedAt: new Date().toISOString(),
				sourceTabId: "other-tab",
			},
		});

		assert.deepEqual(logouts, ["staff_lock"]);
		assert.deepEqual(switches, ["doctor-2"]);
		assert.deepEqual(branches, ["branch-b"]);

		// Ping-pong / infinite loop guard: remote delivery MUST NOT re-write localStorage or echo back
		const prevStored = localStorageMap.get(LOCAL_STORAGE_CROSS_TAB_KEY);
		let writeCountDuringRemote = 0;
		const origSetItem = mockLocalStorage.setItem;
		mockLocalStorage.setItem = (k: string, v: string) => {
			writeCountDuringRemote += 1;
			origSetItem(k, v);
		};
		try {
			fireStorageEvent({
				eventId: "remote-logout-2",
				type: "auth_logout",
				sourceTabId: "other-tab",
				timestamp: Date.now(),
				payload: {
					reason: "clinic_logout",
					organizationId: "org-1",
					updatedAt: new Date().toISOString(),
					sourceTabId: "other-tab",
				},
			});
			// Replaying identical eventId must be deduped and trigger zero handlers
			fireStorageEvent({
				eventId: "remote-logout-2",
				type: "auth_logout",
				sourceTabId: "other-tab",
				timestamp: Date.now(),
				payload: {
					reason: "clinic_logout",
					organizationId: "org-1",
					updatedAt: new Date().toISOString(),
					sourceTabId: "other-tab",
				},
			});
		} finally {
			mockLocalStorage.setItem = origSetItem;
		}
		assert.equal(writeCountDuringRemote, 0, "Handling remote event must never re-write localStorage");
		assert.equal(localStorageMap.get(LOCAL_STORAGE_CROSS_TAB_KEY), prevStored);
		assert.deepEqual(logouts, ["staff_lock", "clinic_logout"]);

		offLogout();
		offSwitch();
		offBranch();
	});

	test("applyCrossTabBranchSwitchEvent preserves IDB PHI on same-org switch and wipes PHI on cross-org switch with branchId=null", async () => {
		const clinicalStore = new Map<string, unknown>([
			["visit_vis-xt-1", { cacheKey: "visit_vis-xt-1", data: { secret: "A" } }],
			["pricelist:org-a", { cacheKey: "pricelist:org-a", data: [] }],
			["icd10_K02", { cacheKey: "icd10_K02", data: {} }],
		]);
		const mutationsStore = new Map<string, unknown>([
			["mut-xt-1", { mutationId: "mut-xt-1", status: "pending" }],
		]);
		const storesByName = new Map<string, Map<string, unknown>>([
			[CLINICAL_CACHE_STORE_NAME, clinicalStore],
			[MUTATIONS_STORE_NAME, mutationsStore],
		]);
		const prevIdb = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
		const fakeDb = {
			objectStoreNames: { contains: (name: string) => storesByName.has(name) },
			close: () => {},
			transaction: () => {
				const tx: {
					oncomplete: (() => void) | null;
					onerror: (() => void) | null;
					onabort: (() => void) | null;
					error: unknown;
					objectStore: (name: string) => {
						getAllKeys: () => { result: string[]; onsuccess: (() => void) | null; onerror: (() => void) | null; error: unknown };
						delete: (key: string) => { onsuccess: (() => void) | null; onerror: (() => void) | null; error: unknown };
					};
				} = {
					oncomplete: null,
					onerror: null,
					onabort: null,
					error: null,
					objectStore: (name: string) => {
						const backing = storesByName.get(name);
						return {
							getAllKeys: () => {
								const req = { result: backing ? Array.from(backing.keys()) : [], onsuccess: null as (() => void) | null, onerror: null as (() => void) | null, error: null };
								queueMicrotask(() => {
									req.onsuccess?.();
									queueMicrotask(() => tx.oncomplete?.());
								});
								return req;
							},
							delete: (key: string) => {
								backing?.delete(key);
								const req = { onsuccess: null as (() => void) | null, onerror: null as (() => void) | null, error: null };
								queueMicrotask(() => req.onsuccess?.());
								return req;
							},
						};
					},
				};
				return tx;
			},
		};
		Object.defineProperty(globalThis, "indexedDB", {
			configurable: true,
			writable: true,
			value: {
				open: () => {
					const openReq = {
						result: fakeDb,
						error: null,
						onsuccess: null as (() => void) | null,
						onerror: null as (() => void) | null,
						onupgradeneeded: null as (() => void) | null,
						onblocked: null as (() => void) | null,
					};
					queueMicrotask(() => openReq.onsuccess?.());
					return openReq;
				},
			},
		});
		clearInMemoryOfflineStorage();
		resetOfflineDbConnection();
		inMemoryClinicalCacheMap.set("visit_vis-xt-1", {
			cacheKey: "visit_vis-xt-1",
			entityKind: "visit",
			entityId: "vis-xt-1",
			data: { secret: "A" },
			cachedAtMs: Date.now(),
			cachedAtIso: new Date().toISOString(),
		});

		try {
			useClinicShellStore.getState().setActiveBranchId("branch-1");
			useAppStore.getState().setActiveClinicId("branch-1");

			// Same-org switch preserves PHI
			applyCrossTabBranchSwitchEvent(
				{ branchId: "branch-2", organizationId: "org-a", prevOrganizationId: "org-a" },
				"org-a",
			);
			await new Promise((resolve) => setTimeout(resolve, 20));
			assert.equal(useClinicShellStore.getState().activeBranchId, "branch-2");
			assert.equal(clinicalStore.has("visit_vis-xt-1"), true);

			// Legacy event without organizationId keeps PHI on same local org
			applyCrossTabBranchSwitchEvent({ branchId: "branch-3" }, "org-a");
			await new Promise((resolve) => setTimeout(resolve, 20));
			assert.equal(useClinicShellStore.getState().activeBranchId, "branch-3");
			assert.equal(clinicalStore.has("visit_vis-xt-1"), true);

			// Cross-org switch even with branchId=null triggers full PHI wipe
			applyCrossTabBranchSwitchEvent(
				{ branchId: null, organizationId: "org-b", prevOrganizationId: "org-a" },
				"org-a",
			);
			await new Promise((resolve) => setTimeout(resolve, 25));
			assert.equal(useClinicShellStore.getState().activeBranchId, null);
			assert.equal(clinicalStore.has("visit_vis-xt-1"), false);
			assert.equal(inMemoryClinicalCacheMap.has("visit_vis-xt-1"), false);
			assert.equal(clinicalStore.has("pricelist:org-a"), true);
			assert.equal(clinicalStore.has("icd10_K02"), true);
			assert.equal(mutationsStore.has("mut-xt-1"), true);
		} finally {
			clearInMemoryOfflineStorage();
			resetOfflineDbConnection();
			if (prevIdb) Object.defineProperty(globalThis, "indexedDB", prevIdb);
			else Reflect.deleteProperty(globalThis, "indexedDB");
		}
	});

	test("executeStaffLogoutBarrier with preserveClinicToken keeps clinic token and clears staff token + dirty state", async () => {
		localStorageMap.set(DENTE_CLINIC_TOKEN_KEY, "clinic-tok-keep");
		localStorageMap.set(DENTE_STAFF_TOKEN_KEY, "staff-tok-wipe");
		useVisitStore.setState({ transcript: "Черновик жалоб врача" });

		await executeStaffLogoutBarrier({
			organizationId: "org-lock-test",
			prevStaffId: "staff-1",
			preserveClinicToken: true,
			skipRouteRedirect: true,
		});

		assert.equal(localStorageMap.get(DENTE_CLINIC_TOKEN_KEY), "clinic-tok-keep");
		assert.equal(localStorageMap.get(DENTE_STAFF_TOKEN_KEY), undefined);
		assert.equal(useVisitStore.getState().transcript, "");
	});

	test("detectBrowserClinicTimezone and former Europe/Samara defaults honor Europe/Moscow SSOT", () => {
		assert.equal(detectBrowserClinicTimezone("Asia/Vladivostok"), "Asia/Vladivostok");
		assert.equal(detectBrowserClinicTimezone("Europe/Samara"), "Europe/Samara");
		assert.equal(detectBrowserClinicTimezone("MSK+5"), "Europe/Moscow");
		assert.equal(detectBrowserClinicTimezone("+04:00"), "Europe/Moscow");
		assert.equal(detectBrowserClinicTimezone(""), "Europe/Moscow");

		// 2026-05-10T20:30:00Z -> Moscow (UTC+3) is 2026-05-10 23:30; Samara (UTC+4) is 2026-05-11 00:30.
		const boundaryIso = "2026-05-10T20:30:00.000Z";
		assert.equal(formatRuDateShort(boundaryIso), "10.05.2026");
		assert.equal(formatRuDateShort(boundaryIso, "Europe/Samara"), "11.05.2026");
		assert.equal(formatRuDateShort(boundaryIso, "Asia/Vladivostok"), "11.05.2026");

		const receiptText = visitSaveReceiptText({
			status: "saved",
			savedAt: boundaryIso,
			serverRevision: 7,
		});
		assert.ok(receiptText.includes("23:30"), `Ожидалось московское время 23:30, получено: ${receiptText}`);

		const slotsRes = computeQuickBookingSlots({
			todayIso: "2026-05-10",
			appointments: [],
			clinicSettings: { profile: {}, staff: [], chairs: [] },
		});
		assert.equal(slotsRes.slots.length, 3);
	});
});
