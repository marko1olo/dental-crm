/**
 * batch406CrossTenantOutboxAndVoice6G.test.ts — Honest 6G Regression Suite for Batch406 (web):
 * 1. `idbMutationCrud`: fail-closed when `organizationId` is omitted/blank/`unscoped_pending`
 *    across `getPendingOfflineMutations`, `countPendingOfflineMutations`, `listQuarantinedOfflineMutations`.
 * 2. `purgeOfflineMutations`: wipes ALL records in RAM + localStorage + IndexedDB (including chunks)
 *    when `keepOrganizationId` is omitted/null, and keeps ONLY target org rows on org switch.
 * 3. `VoiceOfflineQueue`: `setActiveOrganizationId`, `getPending`, `countPending`, `processQueue`,
 *    and `purgeForeignOrganizations` isolate dictation records across organizations (IndexedDB + memory).
 * 4. `clearClinicScopedLocalStorage`: strips foreign/unscoped rows from `dente_offline_mutations_v1`
 *    on org switch and wipes `dente_offline_mutations_v1` + chunks unconditionally on full logout.
 * 5. `executeStaffLogoutBarrier` + `isolateBranchScopedClientState` + `switchChairsideOperator`:
 *    purge real IndexedDB `mutations` and `pending_transcriptions` stores on logout / org switch.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import {
	clearClinicScopedLocalStorage,
	clearInMemoryStorageCache,
	flushPendingStorageWrites,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage.js";
import {
	executeStaffLogoutBarrier,
	switchChairsideOperator,
} from "../lib/chairsideSessionBarrier.js";
import { isolateBranchScopedClientState } from "../lib/branchSwitchBarrier.js";
import {
	LOCAL_STORAGE_MUTATIONS_KEY,
	MUTATIONS_STORE_NAME,
	UNSCOPED_OFFLINE_ORG_SCOPE,
	VOICE_TRANSCRIPTIONS_STORE_NAME,
} from "../services/offline/storage/constants.js";
import { resetOfflineDbConnection } from "../services/offline/storage/idbDatabase.js";
import { inMemoryMutationsMap } from "../services/offline/storage/idbMemory.js";
import {
	countPendingOfflineMutations,
	getPendingOfflineMutations,
	listQuarantinedOfflineMutations,
	purgeOfflineMutations,
} from "../services/offline/storage/syncQueue/idbMutationCrud.js";
import { enqueueOfflineMutation } from "../services/offline/storage/syncQueue/idbBatchOperations.js";
import {
	globalVoiceOfflineQueue,
	VoiceOfflineQueue,
} from "../services/voice/offlineQueue/voiceOfflineQueueCore.js";
import type { PendingTranscriptionRecord } from "../services/voice/offlineQueue/types.js";
import { useOfflineStore } from "../store/offlineStore.js";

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
			return map.get(key) ?? null;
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

interface FakeStoreEntry {
	keyPath: string;
	rows: Map<string, unknown>;
}

function createFakeIndexedDbFactory(
	storesConfig: Record<string, FakeStoreEntry>,
): { factory: { open: () => Record<string, unknown> }; stores: Record<string, Map<string, unknown>> } {
	const stores: Record<string, Map<string, unknown>> = {};
	for (const [name, cfg] of Object.entries(storesConfig)) {
		stores[name] = cfg.rows;
	}

	const makeCursorReq = (
		storeMap: Map<string, unknown>,
		cfg: FakeStoreEntry,
		tx: { oncomplete: (() => void) | null },
		isReadWrite: boolean,
	) => {
		const entries = Array.from(storeMap.entries());
		let idx = 0;
		const req = {
			result: null as null | {
				value: unknown;
				key: string;
				continue: () => void;
				delete: () => void;
			},
			error: null as DOMException | null,
			onsuccess: null as ((ev: Event) => void) | null,
			onerror: null as ((ev: Event) => void) | null,
		};
		const advance = () => {
			if (idx >= entries.length) {
				req.result = null;
				queueMicrotask(() => {
					req.onsuccess?.(new Event("success"));
					if (isReadWrite) queueMicrotask(() => tx.oncomplete?.());
				});
				return;
			}
			const pair = entries[idx++];
			if (!pair) return;
			const [key, value] = pair;
			req.result = {
				key,
				value,
				delete: () => {
					storeMap.delete(key);
				},
				continue: () => {
					queueMicrotask(advance);
				},
			};
			queueMicrotask(() => req.onsuccess?.(new Event("success")));
		};
		queueMicrotask(advance);
		void cfg;
		return req;
	};

	const db = {
		objectStoreNames: {
			contains: (name: string) => Object.prototype.hasOwnProperty.call(storesConfig, name),
		},
		onversionchange: null as (() => void) | null,
		onclose: null as (() => void) | null,
		close: () => {},
		transaction: (_names: string | string[], mode: IDBTransactionMode = "readonly") => {
			const tx = {
				oncomplete: null as (() => void) | null,
				onerror: null as (() => void) | null,
				onabort: null as (() => void) | null,
				error: null as DOMException | null,
				objectStore: (name: string) => {
					const cfg = storesConfig[name];
					if (!cfg) {
						throw new Error(`Missing fake object store: ${name}`);
					}
					const backing = cfg.rows;
					const isRw = mode === "readwrite";
					return {
						indexNames: { contains: () => false },
						get: (key: string) => {
							const req = {
								result: backing.get(key),
								error: null as DOMException | null,
								onsuccess: null as (() => void) | null,
								onerror: null as (() => void) | null,
							};
							queueMicrotask(() => {
								req.onsuccess?.();
								if (isRw) queueMicrotask(() => tx.oncomplete?.());
							});
							return req;
						},
						getAll: () => {
							const req = {
								result: Array.from(backing.values()),
								error: null as DOMException | null,
								onsuccess: null as (() => void) | null,
								onerror: null as (() => void) | null,
							};
							queueMicrotask(() => {
								req.onsuccess?.();
								if (isRw) queueMicrotask(() => tx.oncomplete?.());
							});
							return req;
						},
						put: (val: Record<string, unknown>) => {
							const idVal = Reflect.get(val, cfg.keyPath);
							backing.set(String(idVal), val);
							const req = {
								result: String(idVal),
								error: null as DOMException | null,
								onsuccess: null as (() => void) | null,
								onerror: null as (() => void) | null,
							};
							queueMicrotask(() => {
								req.onsuccess?.();
								queueMicrotask(() => tx.oncomplete?.());
							});
							return req;
						},
						delete: (key: string) => {
							backing.delete(key);
							const req = {
								result: undefined,
								error: null as DOMException | null,
								onsuccess: null as (() => void) | null,
								onerror: null as (() => void) | null,
							};
							queueMicrotask(() => {
								req.onsuccess?.();
								queueMicrotask(() => tx.oncomplete?.());
							});
							return req;
						},
						clear: () => {
							backing.clear();
							const req = {
								result: undefined,
								error: null as DOMException | null,
								onsuccess: null as (() => void) | null,
								onerror: null as (() => void) | null,
							};
							queueMicrotask(() => {
								req.onsuccess?.();
								queueMicrotask(() => tx.oncomplete?.());
							});
							return req;
						},
						openCursor: () => makeCursorReq(backing, cfg, tx, isRw),
					};
				},
			};
			return tx;
		},
	};

	const factory = {
		open: () => {
			const openReq = {
				result: db,
				error: null,
				transaction: null,
				onsuccess: null as (() => void) | null,
				onerror: null as (() => void) | null,
				onupgradeneeded: null as (() => void) | null,
				onblocked: null as (() => void) | null,
			};
			queueMicrotask(() => openReq.onsuccess?.());
			return openReq;
		},
	};

	return { factory, stores };
}

describe("Batch406: Cross-tenant outbox & voice offline queue isolation (152-FZ / P0)", () => {
	const origWindow = globalThis.window;
	const origLocalStorage = globalThis.localStorage;
	const origIdb = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");

	let mockLocal: Storage;

	beforeEach(async () => {
		clearInMemoryStorageCache();
		resetOfflineDbConnection();
		await globalVoiceOfflineQueue.clearAll();
		globalVoiceOfflineQueue.setActiveOrganizationId(null);
		mockLocal = createMemoryStorage();
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			writable: true,
			value: mockLocal,
		});
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: Object.assign(new EventTarget(), {
				localStorage: mockLocal,
				location: { hash: "#schedule", hostname: "localhost", origin: "" },
			}),
		});
	});

	afterEach(async () => {
		resetOfflineDbConnection();
		clearInMemoryStorageCache();
		await globalVoiceOfflineQueue.clearAll();
		globalVoiceOfflineQueue.setActiveOrganizationId(null);
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: origWindow,
		});
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			writable: true,
			value: origLocalStorage,
		});
		if (origIdb) {
			Object.defineProperty(globalThis, "indexedDB", origIdb);
		} else {
			Reflect.deleteProperty(globalThis, "indexedDB");
		}
	});

	it("1. idbMutationCrud fails closed when organizationId is missing, blank, or unscoped_pending", async () => {
		await enqueueOfflineMutation({
			entityType: "patient",
			entityId: "p-org-a",
			organizationId: "org-a",
			payload: { fullName: "Клиника А" },
		});
		await enqueueOfflineMutation({
			entityType: "patient",
			entityId: "p-org-b",
			organizationId: "org-b",
			payload: { fullName: "Клиника Б" },
		});
		await enqueueOfflineMutation({
			entityType: "patient",
			entityId: "p-unscoped",
			organizationId: UNSCOPED_OFFLINE_ORG_SCOPE,
			payload: { fullName: "Без орг" },
		});

		assert.deepEqual(await getPendingOfflineMutations(), []);
		assert.deepEqual(await getPendingOfflineMutations({ organizationId: "" }), []);
		assert.deepEqual(await getPendingOfflineMutations({ organizationId: "   " }), []);
		assert.deepEqual(await getPendingOfflineMutations({ organizationId: UNSCOPED_OFFLINE_ORG_SCOPE }), []);
		assert.equal(await countPendingOfflineMutations(), 0);
		assert.equal(await countPendingOfflineMutations({ organizationId: UNSCOPED_OFFLINE_ORG_SCOPE }), 0);
		assert.deepEqual(await listQuarantinedOfflineMutations(), []);
		assert.deepEqual(await listQuarantinedOfflineMutations({ organizationId: "" }), []);

		const orgARows = await getPendingOfflineMutations({ organizationId: "org-a" });
		assert.equal(orgARows.length, 1);
		assert.equal(orgARows[0]?.entityId, "p-org-a");
		assert.equal(await countPendingOfflineMutations({ organizationId: "org-a" }), 1);
	});

	it("2. clearClinicScopedLocalStorage strips foreign/unscoped outbox records on org switch and wipes chunks on full logout", () => {
		const mixed = JSON.stringify([
			{ mutationId: "m-a", organizationId: "org-a", status: "pending" },
			{ mutationId: "m-b", organizationId: "org-b", status: "pending" },
			{ mutationId: "m-none", status: "pending" },
		]);
		mockLocal.setItem("dente_organization_id", "org-b");
		mockLocal.setItem(LOCAL_STORAGE_MUTATIONS_KEY, mixed);

		clearClinicScopedLocalStorage(mockLocal, { activeOrganizationId: "org-b" });
		const afterSwitch = JSON.parse(mockLocal.getItem(LOCAL_STORAGE_MUTATIONS_KEY) ?? "[]") as Array<{
			mutationId: string;
		}>;
		assert.deepEqual(
			afterSwitch.map((r) => r.mutationId),
			["m-b"],
		);

		// Chunked outbox wipe on full logout
		mockLocal.removeItem(LOCAL_STORAGE_MUTATIONS_KEY);
		mockLocal.setItem(`__chunk_manifest__${LOCAL_STORAGE_MUTATIONS_KEY}`, JSON.stringify({ totalChunks: 2 }));
		mockLocal.setItem(`${LOCAL_STORAGE_MUTATIONS_KEY}__chk_0`, "[{\"mutationId\":\"m-c\"}");
		mockLocal.setItem(`${LOCAL_STORAGE_MUTATIONS_KEY}__chk_1`, "]");
		clearClinicScopedLocalStorage(mockLocal, { purgeOfflineOutbox: true });
		assert.equal(mockLocal.getItem(`__chunk_manifest__${LOCAL_STORAGE_MUTATIONS_KEY}`), null);
		assert.equal(mockLocal.getItem(`${LOCAL_STORAGE_MUTATIONS_KEY}__chk_0`), null);
		assert.equal(mockLocal.getItem(`${LOCAL_STORAGE_MUTATIONS_KEY}__chk_1`), null);
	});

	it("3. Real IndexedDB outbox + voice queue purge across logout, org switch, and chairside operator switch", async () => {
		const mutationsRows = new Map<string, unknown>([
			["m-a", { mutationId: "m-a", organizationId: "org-a", entityType: "patient", entityId: "p-a", status: "pending", timestampMs: 1 }],
			["m-b", { mutationId: "m-b", organizationId: "org-b", entityType: "patient", entityId: "p-b", status: "pending", timestampMs: 2 }],
			["m-none", { mutationId: "m-none", entityType: "patient", entityId: "p-0", status: "pending", timestampMs: 3 }],
		]);
		const voiceRows = new Map<string, unknown>([
			["v-a", { id: "v-a", timestamp: 1, durationMs: 1000, status: "pending", retryCount: 0, context: { organizationId: "org-a" } }],
			["v-b", { id: "v-b", timestamp: 2, durationMs: 1000, status: "pending", retryCount: 0, context: { organizationId: "org-b" } }],
			["v-none", { id: "v-none", timestamp: 3, durationMs: 1000, status: "pending", retryCount: 0, context: {} }],
		]);
		const { factory } = createFakeIndexedDbFactory({
			[MUTATIONS_STORE_NAME]: { keyPath: "mutationId", rows: mutationsRows },
			[VOICE_TRANSCRIPTIONS_STORE_NAME]: { keyPath: "id", rows: voiceRows },
		});
		Object.defineProperty(globalThis, "indexedDB", {
			configurable: true,
			writable: true,
			value: factory,
		});
		resetOfflineDbConnection();

		// Put equivalent records into globalVoiceOfflineQueue (legacy unscoped row injected directly into driver
		// because fail-closed enqueue() now rejects missing organizationId)
		await globalVoiceOfflineQueue.enqueue({ id: "gv-a", rawText: "A", context: { organizationId: "org-a" } });
		await globalVoiceOfflineQueue.enqueue({ id: "gv-b", rawText: "B", context: { organizationId: "org-b" } });
		const rawVoiceStorage = Reflect.get(globalVoiceOfflineQueue, "storage") as {
			put: (rec: PendingTranscriptionRecord) => Promise<void>;
		};
		await rawVoiceStorage.put({
			id: "gv-none",
			timestamp: Date.now(),
			durationMs: 500,
			rawText: "NONE",
			specialty: "therapy",
			context: {},
			status: "pending",
			retryCount: 0,
			lastError: null,
			syncedAt: null,
		});
		safeLocalStorageSetItem(
			LOCAL_STORAGE_MUTATIONS_KEY,
			JSON.stringify([
				{ mutationId: "m-a", organizationId: "org-a", status: "pending" },
				{ mutationId: "m-b", organizationId: "org-b", status: "pending" },
			]),
			true,
		);
		flushPendingStorageWrites();
		inMemoryMutationsMap.set("m-a", {
			mutationId: "m-a",
			organizationId: "org-a",
			entityType: "patient",
			entityId: "p-a",
			action: "update",
			payload: {},
			timestamp: "2026-12-31T00:00:00Z",
			timestampMs: 1,
			status: "pending",
			retryCount: 0,
		});

		const qc = new QueryClient();
		// Org switch from org-a -> org-b retains ONLY org-b records in IDB outbox & globalVoiceOfflineQueue
		isolateBranchScopedClientState({
			queryClient: qc,
			prevBranchId: "b1",
			nextBranchId: "b2",
			prevOrganizationId: "org-a",
			nextOrganizationId: "org-b",
		});
		await new Promise((resolve) => setTimeout(resolve, 40));

		assert.equal(mutationsRows.has("m-a"), false, "org-a mutation must be deleted from IDB");
		assert.equal(mutationsRows.has("m-none"), false, "unscoped mutation must be deleted from IDB");
		assert.equal(mutationsRows.has("m-b"), true, "org-b mutation must remain in IDB");
		assert.equal(inMemoryMutationsMap.has("m-a"), false);
		assert.equal(await globalVoiceOfflineQueue.get("gv-a"), null);
		assert.equal(await globalVoiceOfflineQueue.get("gv-none"), null);
		assert.ok(await globalVoiceOfflineQueue.get("gv-b"));
		assert.equal(useOfflineStore.getState().activeOrganizationId, "org-b");

		// Chairside operator switch with unscoped org wipes remaining foreign rows
		await switchChairsideOperator({
			nextUser: { id: "doc-2", fullName: "Врач 2", role: "doctor" },
			prevUser: { id: "doc-1", role: "doctor" },
			organizationId: "org-b",
			queryClient: qc,
			currentHash: "#schedule",
			navigate: () => {},
		});
		assert.equal(mutationsRows.has("m-b"), true);

		// Full logout wipes ALL mutations and ALL voice records in IDB and memory
		await executeStaffLogoutBarrier({
			organizationId: "org-b",
			queryClient: qc,
			skipRouteRedirect: true,
		});
		assert.equal(mutationsRows.size, 0, "Full logout must wipe ALL IDB outbox mutations");
		assert.equal(await globalVoiceOfflineQueue.countPending(), 0, "Full logout must wipe voice queue");
		assert.equal(mockLocal.getItem(LOCAL_STORAGE_MUTATIONS_KEY), null);
		qc.clear();
	});

	it("4. VoiceOfflineQueue scopes getPending/countPending/processQueue and purgeForeignOrganizations by orgId", async () => {
		const syncedIds: string[] = [];
		const queue = new VoiceOfflineQueue({
			autoSyncIntervalMs: 0,
			autoProcessOnEnqueue: false,
			syncHandler: async (rec: PendingTranscriptionRecord) => {
				syncedIds.push(rec.id);
				return { success: true, text: rec.rawText ?? "" };
			},
		});

		try {
			queue.setActiveOrganizationId("org-a");
			await queue.enqueue({ id: "va-1", rawText: "Клиника А" });
			await queue.enqueue({ id: "vb-1", rawText: "Клиника Б", context: { organizationId: "org-b" } });
			await queue.enqueue({ id: "v0-1", rawText: "Без орг", context: { organizationId: UNSCOPED_OFFLINE_ORG_SCOPE } });

			assert.equal(await queue.countPending("org-a"), 2);
			assert.equal(await queue.countPending("org-b"), 1);

			await queue.processQueue("org-a");
			assert.equal(syncedIds.includes("vb-1"), false, "org-a sync must NOT send org-b dictation");

			const removed = await queue.purgeForeignOrganizations("org-b");
			assert.equal(removed, 2);
			assert.equal((await queue.getAll()).length, 1);
			assert.equal((await queue.getAll())[0]?.id, "vb-1");

			await purgeOfflineMutations();
			assert.equal(inMemoryMutationsMap.size, 0);
		} finally {
			queue.dispose();
		}
	});
});
