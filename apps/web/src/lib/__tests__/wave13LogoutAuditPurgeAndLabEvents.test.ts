import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { executeStaffLogoutBarrier } from "../chairsideSessionBarrier.js";
import {
	isolateBranchScopedClientState,
	switchActiveBranchWithIsolation,
} from "../branchSwitchBarrier.js";
import {
	clearOfflineClinicCaches,
	resetOfflineDbConnection,
} from "../../services/offline/offlineStorage.js";
import {
	LOCAL_STORAGE_CLINICAL_CACHE_PREFIX,
	LOCAL_STORAGE_DRAFTS_PREFIX,
	LOCAL_STORAGE_MUTATIONS_KEY,
	LOCAL_STORAGE_ODONTOGRAM_PREFIX,
	LOCAL_STORAGE_PATIENTS_PREFIX,
	LOCAL_STORAGE_SCHEDULES_PREFIX,
	CLINICAL_CACHE_STORE_NAME,
	MUTATIONS_STORE_NAME,
	isNonPiiClinicalCacheKey,
} from "../../services/offline/storage/constants.js";
import { purgePatientClinicalCacheFromIdb } from "../../services/offline/storage/idbClinicalCache.js";
import { executeClearDemoSession } from "../../components/appLayout/topBarModules/TopBarNotices.js";
import {
	clearInMemoryOfflineStorage,
	inMemoryClinicalCacheMap,
} from "../../services/offline/storage/idbMemory.js";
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

	it("3. clearOfflineClinicCaches uses strict non-PII whitelist across 10+ PHI prefixes, vault_snap_*, unknown keys, chunks, manifests & schedule/patient/odontogram caches while keeping outbox & catalogs", () => {
		const phiCacheKeys = [
			"patient_pat-1",
			"patient_administrative_profile_pat-1",
			"patient_pat-2__chk_0",
			"visit_vis-1",
			"visit_diary_vd-1",
			"visit_diary_vd-2__chk_0",
			"payment_pay-1",
			"appointment_apt-1",
			"tooth_state_ts-1",
			"invoice_inv-1",
			"treatment_plan_tp-1",
			"treatment_item_ti-1",
			"clinical_task_ct-1",
			"vault_snap_vault_snap_123_abc",
			"conflict_audit_trail:meta",
			"custom_future_phi_99",
			"patient_pricelist_leak",
			"pricelistpatient",
			"vault_snap_pricelist",
		];
		const manifestKeys = [
			`__chunk_manifest__${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}patient_pat-2`,
			`__chunk_manifest__${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}visit_diary_vd-2`,
			`__chunk_manifest__${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}vault_snap_vault_snap_123_abc`,
		];
		const extraPhiLsKeys = [
			`${LOCAL_STORAGE_SCHEDULES_PREFIX}schedule_org-a_2026-12-27`,
			`${LOCAL_STORAGE_PATIENTS_PREFIX}pat-1`,
			`${LOCAL_STORAGE_ODONTOGRAM_PREFIX}pat-1`,
		];
		const catalogKeys = [
			`${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}service_catalog_item_1`,
			`${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}pricelist:org-a`,
			`${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}pricelist_804n_org-a`,
			`${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}icd10_K02`,
		];
		const catalogManifestKey = `__chunk_manifest__${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}pricelist_804n_org-a`;
		const outboxValue = JSON.stringify([{ mutationId: "m-offline-1", status: "pending" }]);

		assert.equal(isNonPiiClinicalCacheKey("patient_pricelist_leak"), false);
		assert.equal(isNonPiiClinicalCacheKey("pricelistpatient"), false);
		assert.equal(isNonPiiClinicalCacheKey("vault_snap_pricelist"), false);
		assert.equal(isNonPiiClinicalCacheKey("custom_future_phi_99"), false);
		assert.equal(isNonPiiClinicalCacheKey("service_catalog_item_1"), true);
		assert.equal(isNonPiiClinicalCacheKey("pricelist:org-a"), true);
		assert.equal(isNonPiiClinicalCacheKey("pricelist_804n_org-a"), true);
		assert.equal(isNonPiiClinicalCacheKey("icd10_K02"), true);

		for (const cacheKey of phiCacheKeys) {
			safeLocalStorageSetItem(`${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}${cacheKey}`, '{"secret":"phi"}', true);
			inMemoryClinicalCacheMap.set(cacheKey, {
				cacheKey,
				entityKind: "phi",
				entityId: cacheKey,
				data: { secret: true },
				cachedAtMs: Date.now(),
				cachedAtIso: new Date().toISOString(),
			});
		}
		for (const key of [...manifestKeys, ...extraPhiLsKeys]) {
			safeLocalStorageSetItem(key, '{"secret":true}', true);
		}
		for (const key of [...catalogKeys, catalogManifestKey]) {
			safeLocalStorageSetItem(key, '{"catalog":true}', true);
		}
		safeLocalStorageSetItem(LOCAL_STORAGE_MUTATIONS_KEY, outboxValue, true);
		safeLocalStorageSetItem("dente_theme", "light", true);
		inMemoryClinicalCacheMap.set("service_catalog_item_1", {
			cacheKey: "service_catalog_item_1",
			entityKind: "service_catalog_item",
			entityId: "1",
			data: { title: "Осмотр" },
			cachedAtMs: Date.now(),
			cachedAtIso: new Date().toISOString(),
		});
		inMemoryClinicalCacheMap.set("icd10_K02", {
			cacheKey: "icd10_K02",
			entityKind: "icd10",
			entityId: "K02",
			data: { title: "Кариес" },
			cachedAtMs: Date.now(),
			cachedAtIso: new Date().toISOString(),
		});
		flushPendingStorageWrites();

		clearOfflineClinicCaches();
		flushPendingStorageWrites();

		for (const cacheKey of phiCacheKeys) {
			assert.equal(lsMap.has(`${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}${cacheKey}`), false, `LS key ${cacheKey} must be purged`);
			assert.equal(inMemoryClinicalCacheMap.has(cacheKey), false, `RAM key ${cacheKey} must be purged`);
		}
		for (const key of [...manifestKeys, ...extraPhiLsKeys]) {
			assert.equal(lsMap.has(key), false, `extra PHI key ${key} must be purged`);
		}

		assert.equal(lsMap.get(LOCAL_STORAGE_MUTATIONS_KEY), outboxValue);
		assert.equal(lsMap.get("dente_theme"), "light");
		for (const key of [...catalogKeys, catalogManifestKey]) {
			assert.equal(lsMap.has(key), true, `non-PII catalog ${key} must survive`);
		}
		assert.equal(inMemoryClinicalCacheMap.has("service_catalog_item_1"), true);
		assert.equal(inMemoryClinicalCacheMap.has("icd10_K02"), true);
	});

	it("4. purgePatientClinicalCacheFromIdb & executeStaffLogoutBarrier remove all non-whitelisted PHI keys from IDB clinical_cache and preserve mutations & catalogs", async () => {
		const phiEntries: Array<[string, unknown]> = [
			["patient_pat-1", { cacheKey: "patient_pat-1", data: { fio: "Секрет" } }],
			["patient_administrative_profile_pat-1", { cacheKey: "patient_administrative_profile_pat-1", data: {} }],
			["visit_vis-1", { cacheKey: "visit_vis-1", data: {} }],
			["visit_diary_vd-1", { cacheKey: "visit_diary_vd-1", data: {} }],
			["payment_pay-1", { cacheKey: "payment_pay-1", data: {} }],
			["appointment_apt-1", { cacheKey: "appointment_apt-1", data: {} }],
			["tooth_state_ts-1", { cacheKey: "tooth_state_ts-1", data: {} }],
			["invoice_inv-1", { cacheKey: "invoice_inv-1", data: {} }],
			["treatment_plan_tp-1", { cacheKey: "treatment_plan_tp-1", data: {} }],
			["treatment_item_ti-1", { cacheKey: "treatment_item_ti-1", data: {} }],
			["clinical_task_ct-1", { cacheKey: "clinical_task_ct-1", data: {} }],
			["vault_snap_vault_snap_1", { cacheKey: "vault_snap_vault_snap_1", data: {} }],
			["conflict_audit_trail:meta", { cacheKey: "conflict_audit_trail:meta", data: {} }],
			["custom_future_phi_99", { cacheKey: "custom_future_phi_99", data: {} }],
		];
		const clinicalStore = new Map<string, unknown>([
			...phiEntries,
			["service_catalog_item_1", { cacheKey: "service_catalog_item_1", data: { code: "A16" } }],
			["pricelist:org-a", { cacheKey: "pricelist:org-a", data: [] }],
			["pricelist_804n_org-a", { cacheKey: "pricelist_804n_org-a", data: [] }],
			["icd10_K02", { cacheKey: "icd10_K02", data: {} }],
		]);
		const mutationsStore = new Map<string, unknown>([
			["mut-unsent-1", { mutationId: "mut-unsent-1", status: "pending" }],
		]);
		const storesByName = new Map<string, Map<string, unknown>>([
			[CLINICAL_CACHE_STORE_NAME, clinicalStore],
			[MUTATIONS_STORE_NAME, mutationsStore],
		]);

		const prevIdb = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
		const fakeDb = {
			objectStoreNames: { contains: (name: string) => storesByName.has(name) },
			close: () => {},
			transaction: (names: string | string[]) => {
				const tx: {
					oncomplete: (() => void) | null;
					onerror: (() => void) | null;
					onabort: (() => void) | null;
					error: unknown;
					objectStore: (name: string) => {
						getAllKeys: () => { result: string[]; onsuccess: (() => void) | null; onerror: (() => void) | null; error: unknown };
						delete: (key: string) => { onsuccess: (() => void) | null; onerror: (() => void) | null; error: unknown };
						getAll: () => { result: unknown[]; onsuccess: (() => void) | null; onerror: (() => void) | null; error: unknown };
						clear: () => { onsuccess: (() => void) | null; onerror: (() => void) | null; error: unknown };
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
							getAll: () => {
								const req = { result: backing ? Array.from(backing.values()) : [], onsuccess: null as (() => void) | null, onerror: null as (() => void) | null, error: null };
								queueMicrotask(() => {
									req.onsuccess?.();
									queueMicrotask(() => tx.oncomplete?.());
								});
								return req;
							},
							clear: () => {
								backing?.clear();
								const req = { onsuccess: null as (() => void) | null, onerror: null as (() => void) | null, error: null };
								queueMicrotask(() => {
									req.onsuccess?.();
									queueMicrotask(() => tx.oncomplete?.());
								});
								return req;
							},
						};
					},
				};
				void names;
				return tx;
			},
		};
		const fakeIdbFactory = {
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
		};
		Object.defineProperty(globalThis, "indexedDB", {
			configurable: true,
			writable: true,
			value: fakeIdbFactory,
		});
		const outboxValue = JSON.stringify([
			{ mutationId: "mut-unsent-1", organizationId: "org-a", status: "pending" },
		]);
		safeLocalStorageSetItem(LOCAL_STORAGE_MUTATIONS_KEY, outboxValue, true);
		safeLocalStorageSetItem(`${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}patient_pat-1`, '{"secret":true}', true);
		safeLocalStorageSetItem(`${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}vault_snap_1`, '{"secret":true}', true);
		safeLocalStorageSetItem(`${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}service_catalog_item_1`, '{"ok":true}', true);
		flushPendingStorageWrites();
		resetOfflineDbConnection();

		try {
			const removed = await purgePatientClinicalCacheFromIdb();
			assert.equal(removed, phiEntries.length);
			for (const [key] of phiEntries) {
				assert.equal(clinicalStore.has(key), false, `IDB PHI key ${key} must be purged`);
			}
			assert.equal(clinicalStore.has("service_catalog_item_1"), true);
			assert.equal(clinicalStore.has("pricelist:org-a"), true);
			assert.equal(clinicalStore.has("pricelist_804n_org-a"), true);
			assert.equal(clinicalStore.has("icd10_K02"), true);
			assert.equal(mutationsStore.has("mut-unsent-1"), true);

			clinicalStore.set("visit_vis-9", { cacheKey: "visit_vis-9", data: {} });
			await executeStaffLogoutBarrier({
				organizationId: "org-a",
				skipRouteRedirect: true,
			});
			flushPendingStorageWrites();

			assert.equal(clinicalStore.has("visit_vis-9"), false);
			assert.equal(lsMap.has(`${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}patient_pat-1`), false);
			assert.equal(lsMap.has(`${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}vault_snap_1`), false);
			// Full logout (!preserveClinicToken) wipes outbox in both localStorage and IDB (152-FZ cross-tenant safety).
			assert.equal(lsMap.has(LOCAL_STORAGE_MUTATIONS_KEY), false);
			assert.equal(clinicalStore.has("service_catalog_item_1"), true);
			assert.equal(clinicalStore.has("pricelist:org-a"), true);
			assert.equal(clinicalStore.has("icd10_K02"), true);
			assert.equal(mutationsStore.size, 0);
		} finally {
			resetOfflineDbConnection();
			if (prevIdb) Object.defineProperty(globalThis, "indexedDB", prevIdb);
			else Reflect.deleteProperty(globalThis, "indexedDB");
		}
	});

	it("5. branchSwitchBarrier preserves IDB PHI on same-org branch switch and wipes all non-whitelisted PHI on organizationId change", async () => {
		const clinicalStore = new Map<string, unknown>([
			["visit_vis-1", { cacheKey: "visit_vis-1", data: { secret: "A" } }],
			["vault_snap_1", { cacheKey: "vault_snap_1", data: { secret: "A" } }],
			["pricelist:org-a", { cacheKey: "pricelist:org-a", data: [] }],
			["service_catalog_item_1", { cacheKey: "service_catalog_item_1", data: {} }],
			["icd10_K02", { cacheKey: "icd10_K02", data: {} }],
		]);
		const mutationsStore = new Map<string, unknown>([
			["mut-unsent-2", { mutationId: "mut-unsent-2", organizationId: "org-a", status: "pending" }],
			["mut-org-b", { mutationId: "mut-org-b", organizationId: "org-b", status: "pending" }],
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
						getAll: () => { result: unknown[]; onsuccess: (() => void) | null; onerror: (() => void) | null; error: unknown };
						delete: (key: string) => { onsuccess: (() => void) | null; onerror: (() => void) | null; error: unknown };
						clear: () => { onsuccess: (() => void) | null; onerror: (() => void) | null; error: unknown };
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
							getAll: () => {
								const req = { result: backing ? Array.from(backing.values()) : [], onsuccess: null as (() => void) | null, onerror: null as (() => void) | null, error: null };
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
							clear: () => {
								backing?.clear();
								const req = { onsuccess: null as (() => void) | null, onerror: null as (() => void) | null, error: null };
								queueMicrotask(() => {
									req.onsuccess?.();
									queueMicrotask(() => tx.oncomplete?.());
								});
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
		resetOfflineDbConnection();
		inMemoryClinicalCacheMap.set("visit_vis-1", {
			cacheKey: "visit_vis-1",
			entityKind: "visit",
			entityId: "vis-1",
			data: { secret: "A" },
			cachedAtMs: Date.now(),
			cachedAtIso: new Date().toISOString(),
		});
		safeLocalStorageSetItem(
			LOCAL_STORAGE_MUTATIONS_KEY,
			JSON.stringify([
				{ mutationId: "mut-unsent-2", organizationId: "org-a", status: "pending" },
				{ mutationId: "mut-org-b", organizationId: "org-b", status: "pending" },
			]),
			true,
		);
		flushPendingStorageWrites();

		try {
			// Branch switch inside the same clinic keeps offline PHI cache intact
			lsMap.set("dente_organization_id", "org-a");
			const sameOrgRes = isolateBranchScopedClientState({
				prevBranchId: "branch-1",
				nextBranchId: "branch-2",
				prevOrganizationId: "org-a",
				nextOrganizationId: "org-a",
			});
			await new Promise((resolve) => setTimeout(resolve, 15));
			assert.equal(sameOrgRes.wipedOfflinePhi, false);
			assert.equal(clinicalStore.has("visit_vis-1"), true);
			assert.equal(clinicalStore.has("vault_snap_1"), true);
			assert.equal(inMemoryClinicalCacheMap.has("visit_vis-1"), true);

			// Organization switch triggers full PHI wipe even when branchId stays null
			lsMap.set("dente_organization_id", "org-b");
			const crossOrgRes = switchActiveBranchWithIsolation({
				nextBranchId: null,
				prevOrganizationId: "org-a",
				nextOrganizationId: "org-b",
				force: true,
				suppressBroadcast: true,
			});
			await new Promise((resolve) => setTimeout(resolve, 25));
			flushPendingStorageWrites();

			assert.equal(crossOrgRes.switched, true);
			assert.equal(crossOrgRes.wipedOfflinePhi, true);
			assert.equal(clinicalStore.has("visit_vis-1"), false);
			assert.equal(clinicalStore.has("vault_snap_1"), false);
			assert.equal(inMemoryClinicalCacheMap.has("visit_vis-1"), false);
			assert.equal(clinicalStore.has("pricelist:org-a"), true);
			assert.equal(clinicalStore.has("service_catalog_item_1"), true);
			assert.equal(clinicalStore.has("icd10_K02"), true);
			// First switch (org-a -> org-a) runs clearClinicScopedLocalStorage with activeOrgId='org-a',
			// which strips foreign 'mut-org-b' from localStorage; cross-org switch (org-a -> org-b) then
			// strips 'mut-unsent-2' from both IDB and localStorage (preserving IDB 'mut-org-b').
			assert.equal(mutationsStore.has("mut-unsent-2"), false, "org-a mutations must be purged on switch to org-b");
			assert.equal(mutationsStore.has("mut-org-b"), true, "org-b mutations must remain in IDB on switch to org-b");
			assert.equal(lsMap.has(LOCAL_STORAGE_MUTATIONS_KEY), false, "localStorage has no org-b row left after org-a scoped cleanup");

			// Seed fresh org-b and org-c mutations directly before switching to org-c
			mutationsStore.set("mut-keep-c", { mutationId: "mut-keep-c", organizationId: "org-c", status: "pending" });
			mutationsStore.set("mut-drop-b", { mutationId: "mut-drop-b", organizationId: "org-b", status: "pending" });
			safeLocalStorageSetItem(
				LOCAL_STORAGE_MUTATIONS_KEY,
				JSON.stringify([
					{ mutationId: "mut-drop-b", organizationId: "org-b", status: "pending" },
					{ mutationId: "mut-keep-c", organizationId: "org-c", status: "pending" },
				]),
				true,
			);
			flushPendingStorageWrites();

			// Fail-closed: prevOrganizationId = null with non-null nextOrganizationId MUST wipe IDB PHI
			clinicalStore.set("visit_vis-cold-1", { cacheKey: "visit_vis-cold-1", data: { secret: "COLD" } });
			inMemoryClinicalCacheMap.set("visit_vis-cold-1", {
				cacheKey: "visit_vis-cold-1",
				entityKind: "visit",
				entityId: "vis-cold-1",
				data: { secret: "COLD" },
				cachedAtMs: Date.now(),
				cachedAtIso: new Date().toISOString(),
			});
			const coldLoginOrgRes = isolateBranchScopedClientState({
				prevBranchId: "branch-1",
				nextBranchId: "branch-1",
				prevOrganizationId: null,
				nextOrganizationId: "org-c",
			});
			await new Promise((resolve) => setTimeout(resolve, 25));
			assert.equal(coldLoginOrgRes.wipedOfflinePhi, true);
			assert.equal(clinicalStore.has("visit_vis-cold-1"), false);
			assert.equal(inMemoryClinicalCacheMap.has("visit_vis-cold-1"), false);
			assert.equal(clinicalStore.has("pricelist:org-a"), true);
			assert.equal(mutationsStore.has("mut-drop-b"), false, "org-b must be purged on switch to org-c");
			assert.equal(mutationsStore.has("mut-keep-c"), true, "org-c must be preserved on switch to org-c");
			const survivingLs = JSON.parse(lsMap.get(LOCAL_STORAGE_MUTATIONS_KEY) ?? "[]") as Array<{
				mutationId: string;
				organizationId: string;
			}>;
			assert.deepEqual(survivingLs.map((m) => m.mutationId), ["mut-keep-c"]);
		} finally {
			resetOfflineDbConnection();
			if (prevIdb) Object.defineProperty(globalThis, "indexedDB", prevIdb);
			else Reflect.deleteProperty(globalThis, "indexedDB");
		}
	});

	it("6. executeClearDemoSession awaits purgePatientClinicalCacheFromIdb, resets client state without hard reload, strips demo params, and degrades safely when IDB throws", async () => {
		const order: string[] = [];
		const warnings: string[] = [];

		await executeClearDemoSession("#/auth/register", {
			disableDemo: () => order.push("disableDemo"),
			clearOfflineCaches: () => order.push("clearOfflineCaches"),
			removeStorageKey: (key) => order.push(`remove:${key}`),
			purgeIdbPhi: async () => {
				order.push("purge:start");
				await new Promise((resolve) => setTimeout(resolve, 10));
				order.push("purge:end");
				return 4;
			},
			resetClientState: async () => {
				order.push("resetClientState");
			},
			stripDemoUrlParams: (targetHash) => order.push(`strip:${targetHash}`),
			navigateHash: (hash) => order.push(`hash:${hash}`),
			dispatchAuthUpdated: () => order.push("auth-updated"),
			logWarn: (msg) => warnings.push(msg),
		});

		assert.deepEqual(order, [
			"disableDemo",
			"clearOfflineCaches",
			"remove:dente_clinic_token",
			"remove:dente_staff_token",
			"remove:dente_privacy_shield_locked",
			"remove:dente_session_locked",
			"remove:dente_demo_active_role",
			"purge:start",
			"purge:end",
			"resetClientState",
			"strip:#/auth/register",
			"hash:#/auth/register",
			"auth-updated",
		]);
		assert.equal(warnings.length, 0);

		const failOrder: string[] = [];
		await executeClearDemoSession(undefined, {
			disableDemo: () => failOrder.push("disableDemo"),
			clearOfflineCaches: () => failOrder.push("clearOfflineCaches"),
			removeStorageKey: (key) => failOrder.push(`remove:${key}`),
			purgeIdbPhi: async () => {
				failOrder.push("purge:throw");
				throw new Error("IDB unavailable");
			},
			resetClientState: async () => {
				failOrder.push("resetClientState");
			},
			stripDemoUrlParams: (targetHash) => failOrder.push(`strip:${targetHash}`),
			navigateHash: (hash) => failOrder.push(`hash:${hash}`),
			dispatchAuthUpdated: () => failOrder.push("auth-updated"),
			logWarn: (msg) => warnings.push(msg),
		});
		assert.equal(warnings.length, 1);
		assert.match(warnings[0] ?? "", /IDB clinical cache/);
		assert.deepEqual(failOrder.slice(-4), [
			"resetClientState",
			"strip:#/auth/login",
			"hash:#/auth/login",
			"auth-updated",
		]);
	});
});
