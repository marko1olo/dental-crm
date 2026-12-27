import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { loadEmergencyBackupDumpForOrg } from "../../components/sync/OfflineSyncGuardModal.js";
import { computeNextOrgSwitchGeneration } from "../../hooks/useOrgSwitchGeneration.js";
import {
	clearVisitDraftMemoryCache,
	getVisitDraftOffline,
	listVisitDraftsOffline,
	removeVisitDraftOffline,
	saveVisitDraftOffline,
} from "../../offline/offlineVisitDrafting.js";
import {
	clearInMemoryOfflineStorage,
	clearOfflineClinicCaches,
	saveOfflineDraft,
} from "../../services/offline/offlineStorage.js";
import {
	DENTE_CACHED_CLINIC_PROFILE_KEY,
	DENTE_CACHED_DASHBOARD_KEY,
	LOCAL_STORAGE_DRAFTS_PREFIX,
} from "../../services/offline/storage/constants.js";
import type {
	CachedActiveSchedule,
	CachedPatientCard,
	OfflineDraft,
	OfflineMutation,
} from "../../services/offline/types.js";
import {
	clearInMemoryStorageCache,
	flushPendingStorageWrites,
	safeLocalStorageSetItem,
} from "../safeLocalStorage.js";

function createMemoryStorage(initial?: Readonly<Record<string, string>>): {
	storage: Storage;
	map: Map<string, string>;
} {
	const map = new Map<string, string>(Object.entries(initial ?? {}));
	const storage: Storage = {
		get length() {
			return map.size;
		},
		clear() {
			map.clear();
		},
		getItem(key: string) {
			return map.has(key) ? (map.get(key) ?? null) : null;
		},
		key(index: number) {
			return Array.from(map.keys())[index] ?? null;
		},
		removeItem(key: string) {
			map.delete(key);
		},
		setItem(key: string, value: string) {
			map.set(key, String(value));
		},
	};
	return { storage, map };
}

describe("Wave 11: Multi-tenant offline backup, visit drafting, logout purge & orgSwitchGeneration", () => {
	let prevWindow: PropertyDescriptor | undefined;
	let prevLocalStorage: PropertyDescriptor | undefined;
	let lsMap: Map<string, string>;

	beforeEach(() => {
		prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
		prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
		const created = createMemoryStorage();
		lsMap = created.map;
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			writable: true,
			value: created.storage,
		});
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: { localStorage: created.storage },
		});
		clearInMemoryStorageCache();
		clearInMemoryOfflineStorage();
		clearVisitDraftMemoryCache();
	});

	afterEach(() => {
		clearVisitDraftMemoryCache();
		clearInMemoryOfflineStorage();
		clearInMemoryStorageCache();
		if (prevWindow) Object.defineProperty(globalThis, "window", prevWindow);
		else Reflect.deleteProperty(globalThis, "window");
		if (prevLocalStorage) Object.defineProperty(globalThis, "localStorage", prevLocalStorage);
		else Reflect.deleteProperty(globalThis, "localStorage");
	});

	it("1. loadEmergencyBackupDumpForOrg fails closed when orgId is unresolved and isolates org-a vs org-b", async () => {
		const metrics = {
			pendingCount: 2,
			syncingCount: 0,
			failedCount: 0,
			syncedCount: 0,
			totalDrafts: 2,
		};
		const pendingMutations: OfflineMutation[] = [
			{
				mutationId: "mut-a",
				idempotencyKey: "01950000-0000-7000-8000-000000000001",
				entityType: "visit_diary",
				entityId: "v-1",
				action: "update",
				payload: { complaints: "Клиника А" },
				timestamp: "2026-12-27T10:00:00.000Z",
				timestampMs: 1,
				status: "pending",
				retryCount: 0,
				organizationId: "org-a",
			},
			{
				mutationId: "mut-b",
				idempotencyKey: "01950000-0000-7000-8000-000000000002",
				entityType: "visit_diary",
				entityId: "v-2",
				action: "update",
				payload: { complaints: "Клиника Б" },
				timestamp: "2026-12-27T10:01:00.000Z",
				timestampMs: 2,
				status: "pending",
				retryCount: 0,
				organizationId: "org-b",
			},
		];

		await assert.rejects(
			() =>
				loadEmergencyBackupDumpForOrg({
					organizationId: "",
					metrics,
					pendingMutations,
					deps: {
						listDrafts: async () => [],
						listSchedules: async () => [],
						listPatients: async () => [],
						loadAuditTrail: async () => [],
					},
				}),
			/активную клинику/i,
		);

		let capturedDraftFilterOrg: string | undefined;
		let capturedScheduleOrg: string | undefined;
		let capturedPatientOrg: string | undefined;

		const draftA: OfflineDraft = {
			draftKey: "dente_diary_draft:org-a:v-1",
			entityType: "DIARY_043_DRAFT",
			entityId: "v-1",
			data: { note: "A" },
			updatedAt: "2026-12-27T10:00:00.000Z",
			updatedAtMs: 1,
			organizationId: "org-a",
		};
		const draftB: OfflineDraft = {
			draftKey: "dente_diary_draft:org-b:v-2",
			entityType: "DIARY_043_DRAFT",
			entityId: "v-2",
			data: { note: "B" },
			updatedAt: "2026-12-27T10:01:00.000Z",
			updatedAtMs: 2,
			organizationId: "org-b",
		};
		const draftEmpty: OfflineDraft = {
			draftKey: "dente_diary_draft_legacy",
			entityType: "DIARY_043_DRAFT",
			entityId: "v-3",
			data: { note: "unscoped" },
			updatedAt: "2026-12-27T10:02:00.000Z",
			updatedAtMs: 3,
		};

		const scheduleA: CachedActiveSchedule = {
			scheduleKey: "org-a:2026-12-27",
			organizationId: "org-a",
			dateFrom: "2026-12-27",
			dateTo: "2026-12-27",
			appointments: [],
			chairs: [],
			doctors: [],
			cachedAtMs: 1,
			cachedAtIso: "2026-12-27T10:00:00.000Z",
		};
		const scheduleB: CachedActiveSchedule = {
			...scheduleA,
			scheduleKey: "org-b:2026-12-27",
			organizationId: "org-b",
		};
		const scheduleUnscoped: CachedActiveSchedule = {
			scheduleKey: "legacy:2026-12-27",
			dateFrom: "2026-12-27",
			dateTo: "2026-12-27",
			appointments: [],
			chairs: [],
			doctors: [],
			cachedAtMs: 1,
			cachedAtIso: "2026-12-27T10:00:00.000Z",
		};

		const patientA: CachedPatientCard = {
			patientId: "p-a",
			organizationId: "org-a",
			fullName: "Пациент А",
			cachedAtMs: 1,
			cachedAtIso: "2026-12-27T10:00:00.000Z",
		};
		const patientB: CachedPatientCard = {
			patientId: "p-b",
			organizationId: "org-b",
			fullName: "Пациент Б",
			cachedAtMs: 2,
			cachedAtIso: "2026-12-27T10:01:00.000Z",
		};

		const dump = await loadEmergencyBackupDumpForOrg({
			organizationId: "org-a",
			metrics,
			pendingMutations,
			deps: {
				listDrafts: async (filter) => {
					capturedDraftFilterOrg = filter?.organizationId;
					return [draftA, draftB, draftEmpty];
				},
				listSchedules: async (orgId) => {
					capturedScheduleOrg = orgId;
					return [scheduleA, scheduleB, scheduleUnscoped];
				},
				listPatients: async (orgId) => {
					capturedPatientOrg = orgId;
					return [patientA, patientB];
				},
				loadAuditTrail: async () => [],
			},
		});

		assert.equal(capturedDraftFilterOrg, "org-a");
		assert.equal(capturedScheduleOrg, "org-a");
		assert.equal(capturedPatientOrg, "org-a");
		assert.equal(dump.organizationId, "org-a");
		assert.deepEqual(
			dump.data.pendingMutations.map((m) => m.mutationId),
			["mut-a"],
		);
		assert.deepEqual(
			dump.data.drafts.map((d) => d.draftKey),
			["dente_diary_draft:org-a:v-1"],
		);
		assert.deepEqual(
			dump.data.schedules.map((s) => s.scheduleKey),
			["org-a:2026-12-27"],
		);
		assert.deepEqual(
			dump.data.patients.map((p) => p.patientId),
			["p-a"],
		);
	});

	it("2. offlineVisitDrafting isolates L1 RAM & persistent storage across org-1 vs org-10 and fails closed when unscoped", async () => {
		await saveVisitDraftOffline({
			patientId: "pat-shared",
			visitId: "vis-shared",
			organizationId: "org-1",
			complaints: "Боль в 1.6 (клиника 1)",
		});
		await saveVisitDraftOffline({
			patientId: "pat-shared",
			visitId: "vis-shared",
			organizationId: "org-10",
			complaints: "Боль в 4.6 (клиника 10)",
		});

		const fromOrg1 = await getVisitDraftOffline("pat-shared", "vis-shared", "org-1");
		const fromOrg10 = await getVisitDraftOffline("pat-shared", "vis-shared", "org-10");
		assert.equal(fromOrg1?.complaints, "Боль в 1.6 (клиника 1)");
		assert.equal(fromOrg10?.complaints, "Боль в 4.6 (клиника 10)");

		const listUnscoped = await listVisitDraftsOffline("pat-shared");
		assert.equal(listUnscoped.length, 0);

		const listOrg1 = await listVisitDraftsOffline("pat-shared", "org-1");
		const listOrg10 = await listVisitDraftsOffline("pat-shared", "org-10");
		assert.equal(listOrg1.length, 1);
		assert.equal(listOrg1[0]?.draft.complaints, "Боль в 1.6 (клиника 1)");
		assert.equal(listOrg10.length, 1);
		assert.equal(listOrg10[0]?.draft.complaints, "Боль в 4.6 (клиника 10)");

		// Remove in org-1 must preserve org-10
		await removeVisitDraftOffline("pat-shared", "vis-shared", "org-1");
		assert.equal(await getVisitDraftOffline("pat-shared", "vis-shared", "org-1"), null);
		assert.equal(
			(await getVisitDraftOffline("pat-shared", "vis-shared", "org-10"))?.complaints,
			"Боль в 4.6 (клиника 10)",
		);
	});

	it("3. clearOfflineClinicCaches wipes both colon-scoped and legacy dente_offline_draft_v1:* on logout while preserving non-draft prefs", async () => {
		await saveOfflineDraft(
			"dente_diary_draft:org-a:v-1",
			"DIARY_043_DRAFT",
			"v-1",
			{ complaints: "A" },
			"org-a",
		);
		const scopedKey = `${LOCAL_STORAGE_DRAFTS_PREFIX}dente_diary_draft:org-a:v-1`;
		const legacyKey = `${LOCAL_STORAGE_DRAFTS_PREFIX}dente_diary_draft_legacy-v2`;
		const chunkManifestKey = `__chunk_manifest__${LOCAL_STORAGE_DRAFTS_PREFIX}dente_diary_draft:org-b:v-3`;
		safeLocalStorageSetItem(scopedKey, JSON.stringify({ draftKey: "dente_diary_draft:org-a:v-1", organizationId: "org-a" }), true);
		safeLocalStorageSetItem(legacyKey, JSON.stringify({ draftKey: "dente_diary_draft_legacy-v2", organizationId: "org-a" }), true);
		safeLocalStorageSetItem(chunkManifestKey, JSON.stringify({ totalChunks: 1, totalLength: 10 }), true);
		safeLocalStorageSetItem(DENTE_CACHED_DASHBOARD_KEY, "{}", true);
		safeLocalStorageSetItem(DENTE_CACHED_CLINIC_PROFILE_KEY, "{}", true);
		safeLocalStorageSetItem("dente_theme", "dark", true);
		flushPendingStorageWrites();

		assert.equal(lsMap.has(scopedKey), true);
		assert.equal(lsMap.has(legacyKey), true);
		assert.equal(lsMap.has(chunkManifestKey), true);

		clearOfflineClinicCaches();
		flushPendingStorageWrites();

		assert.equal(lsMap.has(scopedKey), false);
		assert.equal(lsMap.has(legacyKey), false);
		assert.equal(lsMap.has(chunkManifestKey), false);
		assert.equal(lsMap.has(DENTE_CACHED_DASHBOARD_KEY), false);
		assert.equal(lsMap.has(DENTE_CACHED_CLINIC_PROFILE_KEY), false);
		assert.equal(lsMap.get("dente_theme"), "dark");
	});

	it("4. computeNextOrgSwitchGeneration skips cold-start null -> org-a and increments only on real org-a -> org-b switch", () => {
		const coldStart = computeNextOrgSwitchGeneration(null, "org-a", 0);
		assert.deepEqual(coldStart, { generation: 0, nextNonEmptyOrgId: "org-a" });

		const sameOrg = computeNextOrgSwitchGeneration(coldStart.nextNonEmptyOrgId, "org-a", coldStart.generation);
		assert.deepEqual(sameOrg, { generation: 0, nextNonEmptyOrgId: "org-a" });

		const logoutNull = computeNextOrgSwitchGeneration(sameOrg.nextNonEmptyOrgId, null, sameOrg.generation);
		assert.deepEqual(logoutNull, { generation: 0, nextNonEmptyOrgId: "org-a" });

		const switched = computeNextOrgSwitchGeneration(logoutNull.nextNonEmptyOrgId, "org-b", logoutNull.generation);
		assert.deepEqual(switched, { generation: 1, nextNonEmptyOrgId: "org-b" });

		const backToA = computeNextOrgSwitchGeneration(switched.nextNonEmptyOrgId, "org-a", switched.generation);
		assert.deepEqual(backToA, { generation: 2, nextNonEmptyOrgId: "org-a" });
	});
});
