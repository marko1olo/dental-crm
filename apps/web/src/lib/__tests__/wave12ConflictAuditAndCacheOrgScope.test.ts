import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { loadEmergencyBackupDumpForOrg } from "../../components/sync/OfflineSyncGuardModal.js";
import {
	UNSCOPED_OFFLINE_ORG_SCOPE,
} from "../../services/offline/storage/constants.js";
import {
	cacheActiveSchedule,
	cachePatientCard,
	getCachedActiveSchedule,
	getCachedPatientCard,
	listCachedActiveSchedules,
	listCachedPatientCards,
	listPatientClinicalCache,
	savePatientClinicalCache,
} from "../../services/offline/storage/idbClinicalCache.js";
import { clearInMemoryOfflineStorage } from "../../services/offline/storage/idbMemory.js";
import {
	clearConflictAuditTrailAsync,
	flushConflictAuditTrailPersistence,
	getConflictAuditTrail,
	loadConflictAuditTrailFromIdb,
	recordConflictAudit,
} from "../../services/sync/conflictResolver.js";
import type { ConflictAuditRecord } from "../../services/sync/types.js";
import {
	clearInMemoryStorageCache,
} from "../safeLocalStorage.js";

function createMemoryStorage(): Storage {
	const map = new Map<string, string>();
	return {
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
}

describe("Wave 12: ConflictAuditRecord & idbClinicalCache strict organizationId isolation", () => {
	let prevWindow: PropertyDescriptor | undefined;
	let prevLocalStorage: PropertyDescriptor | undefined;

	beforeEach(async () => {
		prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
		prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
		const storage = createMemoryStorage();
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			writable: true,
			value: storage,
		});
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: { localStorage: storage },
		});
		clearInMemoryStorageCache();
		clearInMemoryOfflineStorage();
		await clearConflictAuditTrailAsync();
	});

	afterEach(async () => {
		await clearConflictAuditTrailAsync();
		clearInMemoryOfflineStorage();
		clearInMemoryStorageCache();
		if (prevWindow) Object.defineProperty(globalThis, "window", prevWindow);
		else Reflect.deleteProperty(globalThis, "window");
		if (prevLocalStorage) Object.defineProperty(globalThis, "localStorage", prevLocalStorage);
		else Reflect.deleteProperty(globalThis, "localStorage");
	});

	it("1. conflictResolver strictly isolates org-a vs org-b and rejects empty/legacy/unscoped organizationId", async () => {
		recordConflictAudit({
			entityKind: "visit_diary",
			entityId: "v-a",
			mutationId: "m-a",
			organizationId: "org-a",
			conflicts: [
				{
					field: "treatment",
					clientValue: "A local",
					serverValue: "A server",
					resolvedValue: "A merged",
					strategy: "field_merge",
					winner: "merged",
					reason: "Тест org-a",
				},
			],
		});
		recordConflictAudit({
			entityKind: "visit_diary",
			entityId: "v-b",
			mutationId: "m-b",
			organizationId: "org-b",
			conflicts: [
				{
					field: "treatment",
					clientValue: "B local",
					serverValue: "B server",
					resolvedValue: "B merged",
					strategy: "field_merge",
					winner: "merged",
					reason: "Тест org-b",
				},
			],
		});
		recordConflictAudit({
			entityKind: "visit_diary",
			entityId: "v-legacy",
			mutationId: "m-legacy",
			conflicts: [
				{
					field: "notes",
					clientValue: "legacy local",
					serverValue: "legacy server",
					resolvedValue: "legacy",
					strategy: "lww",
					winner: "client",
					reason: "Без organizationId",
				},
			],
		});

		await flushConflictAuditTrailPersistence();

		const orgAMem = getConflictAuditTrail({ organizationId: "org-a" });
		assert.deepEqual(orgAMem.map((r) => r.entityId), ["v-a"]);

		const orgBIdb = await loadConflictAuditTrailFromIdb({ organizationId: "org-b" });
		assert.deepEqual(orgBIdb.map((r) => r.entityId), ["v-b"]);

		const emptyOrg = await loadConflictAuditTrailFromIdb({ organizationId: "" });
		assert.equal(emptyOrg.length, 0);

		const unscopedOrg = await loadConflictAuditTrailFromIdb({
			organizationId: UNSCOPED_OFFLINE_ORG_SCOPE,
		});
		assert.equal(unscopedOrg.length, 0);

		// Unfiltered read preserves backward compatibility for internal diagnostics
		const all = await loadConflictAuditTrailFromIdb();
		assert.equal(all.length, 3);
	});

	it("2. loadEmergencyBackupDumpForOrg passes organizationId to loadAuditTrail and drops foreign/empty audit records", async () => {
		let capturedAuditOrg: string | undefined;
		const records: ConflictAuditRecord[] = [
			{
				conflictId: "c-a",
				entityKind: "visit_diary",
				entityId: "v-1",
				mutationId: "m-1",
				organizationId: "org-a",
				field: "notes",
				clientValue: "1",
				serverValue: "2",
				resolvedValue: "1",
				strategy: "lww",
				winner: "client",
				resolvedAtIso: "2026-12-27T10:00:00.000Z",
				reason: "org-a",
			},
			{
				conflictId: "c-b",
				entityKind: "visit_diary",
				entityId: "v-2",
				mutationId: "m-2",
				organizationId: "org-b",
				field: "notes",
				clientValue: "3",
				serverValue: "4",
				resolvedValue: "3",
				strategy: "lww",
				winner: "client",
				resolvedAtIso: "2026-12-27T10:01:00.000Z",
				reason: "org-b",
			},
			{
				conflictId: "c-empty",
				entityKind: "visit_diary",
				entityId: "v-3",
				mutationId: "m-3",
				field: "notes",
				clientValue: "5",
				serverValue: "6",
				resolvedValue: "5",
				strategy: "lww",
				winner: "client",
				resolvedAtIso: "2026-12-27T10:02:00.000Z",
				reason: "legacy empty org",
			},
		];

		const dump = await loadEmergencyBackupDumpForOrg({
			organizationId: "org-a",
			metrics: {
				pendingCount: 0,
				syncingCount: 0,
				failedCount: 0,
				syncedCount: 0,
				totalDrafts: 0,
			},
			pendingMutations: [],
			deps: {
				listDrafts: async () => [],
				listSchedules: async () => [],
				listPatients: async () => [],
				loadAuditTrail: async (filter) => {
					capturedAuditOrg = filter?.organizationId;
					return records;
				},
			},
		});

		assert.equal(capturedAuditOrg, "org-a");
		assert.deepEqual(
			dump.data.conflictAuditTrail.map((r) => r.conflictId),
			["c-a"],
		);
	});

	it("3. idbClinicalCache excludes empty-org and foreign-org entries across clinical cache, schedules and patients", async () => {
		await savePatientClinicalCache("k-org-a", "patient_card_043", "p-1", { name: "A" }, "org-a");
		await savePatientClinicalCache("k-org-b", "patient_card_043", "p-2", { name: "B" }, "org-b");
		await savePatientClinicalCache("k-empty", "patient_card_043", "p-3", { name: "Empty" }, undefined);

		const clinicalA = await listPatientClinicalCache("patient_card_043", "org-a");
		assert.deepEqual(clinicalA.map((x) => x.cacheKey), ["k-org-a"]);
		assert.equal((await listPatientClinicalCache("patient_card_043", "")).length, 0);
		assert.equal(
			(await listPatientClinicalCache("patient_card_043", UNSCOPED_OFFLINE_ORG_SCOPE)).length,
			0,
		);

		await cacheActiveSchedule({
			date: "2026-12-27",
			organizationId: "org-a",
			appointments: [],
		});
		await cacheActiveSchedule({
			date: "2026-12-27",
			organizationId: "org-b",
			appointments: [],
		});
		await cacheActiveSchedule({
			date: "2026-12-27",
			organizationId: undefined,
			scheduleKey: "schedule_org-a_2026-12-27_legacy",
			appointments: [],
		});

		const schedulesA = await listCachedActiveSchedules("org-a");
		assert.deepEqual(schedulesA.map((s) => s.organizationId), ["org-a"]);
		assert.equal((await listCachedActiveSchedules("")).length, 0);
		assert.equal(await getCachedActiveSchedule("2026-12-27", ""), null);
		assert.equal(await getCachedActiveSchedule("2026-12-27", UNSCOPED_OFFLINE_ORG_SCOPE), null);
		assert.equal(
			(await getCachedActiveSchedule("2026-12-27", "org-a"))?.organizationId,
			"org-a",
		);

		await cachePatientCard({
			patientId: "pat-a",
			organizationId: "org-a",
			personalInfo: { fullName: "Иванова А.А." },
		});
		await cachePatientCard({
			patientId: "pat-b",
			organizationId: "org-b",
			personalInfo: { fullName: "Петров Б.Б." },
		});
		await cachePatientCard({
			patientId: "pat-legacy",
			organizationId: undefined,
			personalInfo: { fullName: "Неизвестный" },
		});

		const patientsA = await listCachedPatientCards("org-a");
		assert.deepEqual(patientsA.map((p) => p.patientId), ["pat-a"]);
		assert.equal((await listCachedPatientCards("")).length, 0);
		assert.equal(await getCachedPatientCard("pat-legacy", "org-a"), null);
		assert.equal(await getCachedPatientCard("pat-b", "org-a"), null);
		assert.equal((await getCachedPatientCard("pat-a", "org-a"))?.patientId, "pat-a");
	});
});
