/**
 * wave8OrgScopedStorageIsolation.test.ts — P0 152-FZ multi-tenant hot-swap isolation tests
 * for Wave 8 storage keys (org-a -> org-b -> org-a, org-a -> org-a reload, missing orgId fallback,
 * logout cleanup across orgs, and brand-free mobile shift consumables).
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { readSavedExecutiveTab, resolveExecutiveTabStorageKey } from "../../components/analytics/ExecutiveDashboard";
import { resolvePerioDraftV1StorageKey, resolvePerioDraftV2StorageKey } from "../../components/perio/perioStorageKeys";
import { hydratePerioDraftForPatient, persistPerioDraftLocally } from "../../components/perio/usePerioStudioState";
import { normalizePerioDentition } from "../../components/perio/perioCatalogData";
import { executeAssignDoctorWeek } from "../../components/schedule/grid/useScheduleChairShiftBulkOps";
import { resolveChairDutyDoctor } from "../../components/schedule/rosterMath/timeSlotGeometry";
import {
	DEFAULT_MOBILE_SHIFT_CONSUMABLES,
	readStoredMobileShiftConsumables,
	resolveMobileShiftConsumablesStorageKey,
} from "../../components/shift/mobileCockpit/useMobileShiftConsumables";
import {
	clearMobileOfflineDrafts,
	exportMobileOfflineDraftsJson,
	loadMobileOfflineDraft,
	saveMobileOfflineDraft,
} from "../../native/mobile/offlineStorageBridge";
import { resolveShiftFinancialModeStorageKey } from "../../shiftViewModules/useShiftFinancialModeState";
import {
	SHIFT_START_TIME_KEY,
	resolveShiftActiveStorageKey,
	resolveShiftStartTimeStorageKey,
} from "../../shiftViewModules/useShiftViewController";
import { buildOrgScopedStorageKey, UNSCOPED_OFFLINE_ORG_SCOPE } from "../orgScope";
import {
	clearInMemoryStorageCache,
	flushPendingStorageWrites,
	safeLocalStorageSetItem,
} from "../safeLocalStorage";

function createStorageMock(): { storage: Storage; map: Map<string, string> } {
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

function setActiveOrg(orgId: string | null, localStorageMock: Storage): void {
	clearInMemoryStorageCache();
	if (orgId) {
		localStorageMock.setItem("dente_organization_id", orgId);
	} else {
		localStorageMock.removeItem("dente_organization_id");
	}
}

describe("Wave 8 — 152-FZ org-scoped storage isolation across all 9+ remaining dente_* keys", () => {
	let prevWin: unknown;
	let prevLs: unknown;
	let prevSs: unknown;
	let ls: Storage;
	let lsMap: Map<string, string>;
	let ss: Storage;

	beforeEach(() => {
		prevWin = Reflect.get(globalThis, "window");
		prevLs = Reflect.get(globalThis, "localStorage");
		prevSs = Reflect.get(globalThis, "sessionStorage");
		const createdLs = createStorageMock();
		ls = createdLs.storage;
		lsMap = createdLs.map;
		ss = createStorageMock().storage;
		Reflect.set(globalThis, "localStorage", ls);
		Reflect.set(globalThis, "sessionStorage", ss);
		Reflect.set(globalThis, "window", {
			localStorage: ls,
			sessionStorage: ss,
			addEventListener: () => {},
			removeEventListener: () => {},
		});
		clearInMemoryStorageCache();
	});

	afterEach(() => {
		flushPendingStorageWrites();
		clearInMemoryStorageCache();
		if (prevWin !== undefined) Reflect.set(globalThis, "window", prevWin);
		else Reflect.deleteProperty(globalThis, "window");
		if (prevLs !== undefined) Reflect.set(globalThis, "localStorage", prevLs);
		else Reflect.deleteProperty(globalThis, "localStorage");
		if (prevSs !== undefined) Reflect.set(globalThis, "sessionStorage", prevSs);
		else Reflect.deleteProperty(globalThis, "sessionStorage");
	});

	it("1. Isolates perio drafts across org-a -> org-b -> org-a, preserves same-org reload, and never writes bare key when orgId missing", () => {
		const screeningA = {
			S1: { code: 4 as const, asterisk: true },
			S2: { code: 0 as const, asterisk: false },
			S3: { code: 0 as const, asterisk: false },
			S4: { code: 0 as const, asterisk: false },
			S5: { code: 0 as const, asterisk: false },
			S6: { code: 0 as const, asterisk: false },
		};
		const teethA = normalizePerioDentition(null).map((t) =>
			t.toothNumber === 16 ? { ...t, distoBuccal: { ...t.distoBuccal, probingDepthMm: 8 } } : t,
		);

		// Missing orgId -> unscoped_pending bucket, never bare dente_perio_draft_v2_pat-1
		setActiveOrg(null, ls);
		persistPerioDraftLocally("pat-1", teethA, screeningA, "prophy_airflow_ultrasound");
		flushPendingStorageWrites();
		assert.equal(lsMap.get("dente_perio_draft_v2_pat-1"), undefined);
		assert.ok(lsMap.has(`dente_perio_draft_v2_${UNSCOPED_OFFLINE_ORG_SCOPE}:pat-1`));

		// org-a write + same-org reload
		setActiveOrg("org-a", ls);
		persistPerioDraftLocally("pat-1", teethA, screeningA, "prophy_airflow_ultrasound");
		flushPendingStorageWrites();
		assert.equal(resolvePerioDraftV2StorageKey("pat-1"), "dente_perio_draft_v2_org-a:pat-1");
		assert.equal(resolvePerioDraftV1StorageKey("pat-1"), "dente_perio_draft_org-a:pat-1");
		clearInMemoryStorageCache();
		const reloadedA = hydratePerioDraftForPatient("pat-1", null);
		assert.equal(reloadedA.teeth.find((t) => t.toothNumber === 16)?.distoBuccal.probingDepthMm, 8);
		assert.equal(reloadedA.screeningMap.S1.code, 4);

		// org-b hot-swap -> zero leakage
		setActiveOrg("org-b", ls);
		const hydratedB = hydratePerioDraftForPatient("pat-1", null);
		assert.notEqual(hydratedB.teeth.find((t) => t.toothNumber === 16)?.distoBuccal.probingDepthMm, 8);
		assert.equal(hydratedB.screeningMap.S1.code, 0);

		// org-a restore
		setActiveOrg("org-a", ls);
		assert.equal(hydratePerioDraftForPatient("pat-1", null).screeningMap.S1.code, 4);
	});

	it("2. Isolates mobile offline drafts per org on hot-swap and wipes all orgs + legacy index on logout", async () => {
		setActiveOrg("org-a", ls);
		await saveMobileOfflineDraft("visit-1", { note: "Секрет клиники А" });
		assert.equal((await loadMobileOfflineDraft("visit-1")).found, true);

		// Same-org reload
		clearInMemoryStorageCache();
		const reloadedA = await loadMobileOfflineDraft("visit-1");
		assert.equal(reloadedA.found, true);
		assert.deepEqual(reloadedA.payload, { note: "Секрет клиники А" });

		// org-b sees nothing
		setActiveOrg("org-b", ls);
		assert.equal((await loadMobileOfflineDraft("visit-1")).found, false);
		const exportB = JSON.parse(await exportMobileOfflineDraftsJson()) as { draftCount: number };
		assert.equal(exportB.draftCount, 0);
		await saveMobileOfflineDraft("visit-2", { note: "Черновик клиники Б" });

		// Logout wipes BOTH org-a, org-b, and legacy unscoped index
		ls.setItem("dente_mobile_draft_index_v1", JSON.stringify(["legacy"]));
		await clearMobileOfflineDrafts();
		for (const key of lsMap.keys()) {
			assert.equal(key.startsWith("dente_mobile_draft_"), false, `Draft leaked after logout: ${key}`);
		}
		assert.equal(lsMap.get("dente_mobile_draft_index_v1"), undefined);
		assert.equal(lsMap.get("dente_mobile_draft_index_v1:org-a"), undefined);
		assert.equal(lsMap.get("dente_mobile_draft_index_v1:org-b"), undefined);
	});

	it("3. Isolates dente_active_patient_id, schedule keys, shift keys, and executive tab across org-a -> org-b", () => {
		setActiveOrg("org-a", ls);
		const activePatKeyA = buildOrgScopedStorageKey("dente_active_patient_id");
		assert.equal(activePatKeyA, "dente_active_patient_id:org-a");
		safeLocalStorageSetItem(activePatKeyA, "pat-clinic-a", true);

		executeAssignDoctorWeek({
			chairId: "chair-1",
			docId: "doc-a",
			fullWeek: false,
			doctors: [{ id: "doc-a", fullName: "Иванов И.И.", role: "doctor" }],
			effectiveChairs: [{ id: "chair-1", name: "Кабинет 1" }],
			dateKey: "2026-09-07",
			setLocalChairAssignments: () => {},
		});
		ls.setItem(buildOrgScopedStorageKey("dente_chair_default_doctors"), JSON.stringify({ "chair-9": "doc-a" }));
		ls.setItem(resolveShiftActiveStorageKey(), "true");
		ls.setItem(resolveShiftStartTimeStorageKey(), "1700000000000");
		ls.setItem(resolveShiftFinancialModeStorageKey(), "chair_rental");
		ss.setItem(resolveExecutiveTabStorageKey(), "payroll");
		assert.equal(SHIFT_START_TIME_KEY, "dente_doctor_shift_start_time");

		// Verify org-a reads own data (flush 400ms debounced storage write before inspecting raw map)
		flushPendingStorageWrites();
		assert.equal(resolveChairDutyDoctor("chair-9", "2026-09-07T10:00:00", undefined, "2026-09-07").doctorId, "doc-a");
		assert.equal(readSavedExecutiveTab(), "payroll");
		assert.equal(lsMap.get("dente_doctor_shifts:org-a")?.includes("doc-a"), true);

		// Hot-swap to org-b -> ZERO bleed from org-a
		setActiveOrg("org-b", ls);
		assert.equal(ls.getItem(buildOrgScopedStorageKey("dente_active_patient_id")), null);
		assert.equal(resolveChairDutyDoctor("chair-9", "2026-09-07T10:00:00", undefined, "2026-09-07").doctorId, null);
		assert.equal(resolveChairDutyDoctor("chair-1", "2026-09-07T10:00:00", undefined, "2026-09-07").doctorId, null);
		assert.equal(ls.getItem(resolveShiftActiveStorageKey()), null);
		assert.equal(ls.getItem(resolveShiftStartTimeStorageKey()), null);
		assert.equal(ls.getItem(resolveShiftFinancialModeStorageKey()), null);
		assert.equal(readSavedExecutiveTab(), null);
		assert.equal(lsMap.get("dente_doctor_shifts"), undefined);

		// Return to org-a -> preserved
		setActiveOrg("org-a", ls);
		assert.equal(readSavedExecutiveTab(), "payroll");
		assert.equal(resolveChairDutyDoctor("chair-9", "2026-09-07T10:00:00", undefined, "2026-09-07").doctorId, "doc-a");
	});

	it("4. Mobile shift consumables are org-scoped and contain zero commercial brands (Ультракаин / Filtek)", () => {
		const forbiddenBrands = /Ультракаин|Filtek/i;
		for (const item of DEFAULT_MOBILE_SHIFT_CONSUMABLES) {
			assert.equal(forbiddenBrands.test(item.name), false, `Commercial brand leaked: ${item.name}`);
		}

		setActiveOrg("org-a", ls);
		const customA = [{ id: "mat-a", name: "Материал клиники А", category: "Терапия", unitName: "шт.", deductedCount: 9, stockRemaining: 1 }];
		ls.setItem(resolveMobileShiftConsumablesStorageKey(), JSON.stringify(customA));
		assert.equal(readStoredMobileShiftConsumables()[0]?.id, "mat-a");

		setActiveOrg("org-b", ls);
		assert.notEqual(readStoredMobileShiftConsumables()[0]?.id, "mat-a");
		assert.equal(readStoredMobileShiftConsumables()[0]?.id, "mat-articaine");
	});
});
