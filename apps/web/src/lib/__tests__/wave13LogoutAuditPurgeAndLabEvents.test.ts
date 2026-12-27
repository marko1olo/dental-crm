import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { executeStaffLogoutBarrier } from "../chairsideSessionBarrier.js";
import {
	clearOfflineClinicCaches,
	resetOfflineDbConnection,
} from "../../services/offline/offlineStorage.js";
import {
	LOCAL_STORAGE_CLINICAL_CACHE_PREFIX,
	LOCAL_STORAGE_DRAFTS_PREFIX,
} from "../../services/offline/storage/constants.js";
import { clearInMemoryOfflineStorage } from "../../services/offline/storage/idbMemory.js";
import {
	clearConflictAuditTrailAsync,
	flushConflictAuditTrailPersistence,
	getConflictAuditTrail,
	loadConflictAuditTrailFromIdb,
	recordConflictAudit,
} from "../../services/sync/conflictResolver.js";
import {
	clearInMemoryStorageCache,
	flushPendingStorageWrites,
	safeLocalStorageSetItem,
} from "../safeLocalStorage.js";

function createMemoryStorage(): { storage: Storage; map: Map<string, string> } {
	const map = new Map<string, string>();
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

describe("Wave 13: Logout purge of conflict_audit_trail & non-REST barrier hygiene", () => {
	let prevWindow: PropertyDescriptor | undefined;
	let prevLocalStorage: PropertyDescriptor | undefined;
	let lsMap: Map<string, string>;

	beforeEach(async () => {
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
			value: {
				localStorage: created.storage,
				location: { hash: "#schedule", pathname: "/" },
				dispatchEvent: () => true,
				addEventListener: () => {},
				removeEventListener: () => {},
			},
		});
		clearInMemoryStorageCache();
		clearInMemoryOfflineStorage();
		resetOfflineDbConnection();
		await clearConflictAuditTrailAsync();
	});

	afterEach(async () => {
		await clearConflictAuditTrailAsync();
		clearInMemoryOfflineStorage();
		clearInMemoryStorageCache();
		resetOfflineDbConnection();
		if (prevWindow) Object.defineProperty(globalThis, "window", prevWindow);
		else Reflect.deleteProperty(globalThis, "window");
		if (prevLocalStorage) Object.defineProperty(globalThis, "localStorage", prevLocalStorage);
		else Reflect.deleteProperty(globalThis, "localStorage");
	});

	it("1. clearOfflineClinicCaches wipes conflict_audit_trail meta/chunks/manifest & offline drafts while keeping dente_theme", () => {
		const draftKey = `${LOCAL_STORAGE_DRAFTS_PREFIX}dente_diary_draft:org-a:v-1`;
		const auditMetaKey = `${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}conflict_audit_trail:meta`;
		const auditChunkKey = `${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}conflict_audit_trail:chunk:0`;
		const auditManifestKey = `__chunk_manifest__${auditChunkKey}`;
		const unrelatedCacheKey = `${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}pricelist:org-a`;

		safeLocalStorageSetItem(draftKey, "{}", true);
		safeLocalStorageSetItem(auditMetaKey, "{}", true);
		safeLocalStorageSetItem(auditChunkKey, "[]", true);
		safeLocalStorageSetItem(auditManifestKey, "{}", true);
		safeLocalStorageSetItem(unrelatedCacheKey, "{}", true);
		safeLocalStorageSetItem("dente_theme", "light", true);
		flushPendingStorageWrites();

		clearOfflineClinicCaches();
		flushPendingStorageWrites();

		assert.equal(lsMap.has(draftKey), false);
		assert.equal(lsMap.has(auditMetaKey), false);
		assert.equal(lsMap.has(auditChunkKey), false);
		assert.equal(lsMap.has(auditManifestKey), false);
		assert.equal(lsMap.get("dente_theme"), "light");
	});

	it("2. executeStaffLogoutBarrier wipes conflictAuditTrail from both RAM and persisted storage across org-a and org-b", async () => {
		recordConflictAudit({
			entityKind: "visit_diary",
			entityId: "v-a",
			mutationId: "m-a",
			organizationId: "org-a",
			conflicts: [
				{
					field: "treatment",
					clientValue: "Секрет А",
					serverValue: "Секрет А2",
					resolvedValue: "Секрет А",
					strategy: "lww",
					winner: "client",
					reason: "Тест логаута",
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
					field: "notes",
					clientValue: "Секрет Б",
					serverValue: "Секрет Б2",
					resolvedValue: "Секрет Б",
					strategy: "lww",
					winner: "client",
					reason: "Тест логаута",
				},
			],
		});
		await flushConflictAuditTrailPersistence();
		flushPendingStorageWrites();

		assert.equal(getConflictAuditTrail({ organizationId: "org-a" }).length, 1);
		assert.equal(getConflictAuditTrail({ organizationId: "org-b" }).length, 1);

		await executeStaffLogoutBarrier({
			organizationId: "org-a",
			skipRouteRedirect: true,
		});
		flushPendingStorageWrites();

		assert.equal(getConflictAuditTrail().length, 0);
		assert.equal((await loadConflictAuditTrailFromIdb({ organizationId: "org-a" })).length, 0);
		assert.equal((await loadConflictAuditTrailFromIdb({ organizationId: "org-b" })).length, 0);
		assert.equal(
			Array.from(lsMap.keys()).some((k) => k.includes("conflict_audit_trail:")),
			false,
		);
	});
});
