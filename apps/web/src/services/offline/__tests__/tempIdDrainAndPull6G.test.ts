import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { computePayloadHash, generateUuidV7 } from "@dental/shared";
import {
	cachePatientCard,
	clearSyncedOfflineMutations,
	enqueueOfflineMutation,
	getCachedPatientCard,
	getOfflineMutationById,
	getPendingOfflineMutations,
	listQuarantinedOfflineMutations,
	offlineSyncService,
	resetOfflineDbConnection,
	savePatientClinicalCache,
	getPatientClinicalCache,
} from "../index";
import { syncEngine } from "../../sync/syncEngine";

interface MockStoreData {
	keyPath: string;
	indexes: Map<string, string>;
	records: Map<string, unknown>;
}

class MockIDBTransaction {
	db: MockIDBDatabase;
	mode: string;
	activeRequests = 0;
	oncomplete: (() => void) | null = null;
	onerror: ((err?: unknown) => void) | null = null;

	constructor(db: MockIDBDatabase, mode: string) {
		this.db = db;
		this.mode = mode;
	}

	private requestDone() {
		this.activeRequests--;
		if (this.activeRequests <= 0) {
			setTimeout(() => {
				if (this.oncomplete) this.oncomplete();
			}, 0);
		}
	}

	objectStore(storeName: string) {
		const store = this.db.stores.get(storeName);
		if (!store) throw new Error(`Store ${storeName} not found`);

		const wrap = (
			req: {
				result?: unknown;
				error?: unknown;
				onsuccess?: (() => void) | null;
				onerror?: (() => void) | null;
			},
			op: () => void,
		) => {
			this.activeRequests++;
			setTimeout(() => {
				try {
					op();
					if (req.onsuccess) req.onsuccess();
				} catch (err) {
					req.error = err;
					if (req.onerror) req.onerror();
				} finally {
					this.requestDone();
				}
			}, 0);
			return req;
		};

		return {
			put: (value: Record<string, unknown>, explicitKey?: string) => {
				const key = explicitKey ?? String(value[store.keyPath]);
				const req: { result?: unknown; error?: unknown; onsuccess?: (() => void) | null; onerror?: (() => void) | null } = { result: key };
				return wrap(req, () => {
					store.records.set(key, JSON.parse(JSON.stringify(value)));
				});
			},
			get: (key: string) => {
				const req: { result?: unknown; error?: unknown; onsuccess?: (() => void) | null; onerror?: (() => void) | null } = {};
				return wrap(req, () => {
					const record = store.records.get(key);
					req.result = record ? JSON.parse(JSON.stringify(record)) : undefined;
				});
			},
			getAll: () => {
				const req: { result?: unknown; error?: unknown; onsuccess?: (() => void) | null; onerror?: (() => void) | null } = {};
				return wrap(req, () => {
					req.result = Array.from(store.records.values()).map((r) =>
						JSON.parse(JSON.stringify(r)),
					);
				});
			},
			delete: (key: string) => {
				const req: { result?: unknown; error?: unknown; onsuccess?: (() => void) | null; onerror?: (() => void) | null } = { result: undefined };
				return wrap(req, () => {
					store.records.delete(key);
				});
			},
		};
	}
}

class MockIDBDatabase {
	name: string;
	version: number;
	objectStoreNames: { contains: (name: string) => boolean };
	stores = new Map<string, MockStoreData>();
	onversionchange: (() => void) | null = null;
	onclose: (() => void) | null = null;

	constructor(name: string, version: number) {
		this.name = name;
		this.version = version;
		this.objectStoreNames = {
			contains: (storeName: string) => this.stores.has(storeName),
		};
	}

	createObjectStore(name: string, options?: { keyPath?: string }) {
		const storeData: MockStoreData = {
			keyPath: options?.keyPath ?? "",
			indexes: new Map(),
			records: new Map(),
		};
		this.stores.set(name, storeData);
		return {
			createIndex: (indexName: string, keyPath: string) => {
				storeData.indexes.set(indexName, keyPath);
			},
		};
	}

	transaction(_storeNames: string | string[], mode: "readonly" | "readwrite") {
		return new MockIDBTransaction(this, mode);
	}

	close() {
		if (this.onclose) this.onclose();
	}
}

function setupMockEnv() {
	const localStorageMap = new Map<string, string>();
	let currentDb: MockIDBDatabase | null = null;

	const mockLocalStorage = {
		getItem: (key: string) => localStorageMap.get(key) ?? null,
		setItem: (key: string, val: string) => localStorageMap.set(key, String(val)),
		removeItem: (key: string) => localStorageMap.delete(key),
		clear: () => localStorageMap.clear(),
		get length() {
			return localStorageMap.size;
		},
		key: (i: number) => Array.from(localStorageMap.keys())[i] ?? null,
	};

	const mockIndexedDb = {
		open: (name: string, version: number) => {
			const req: {
				result?: MockIDBDatabase;
				onupgradeneeded?: (() => void) | null;
				onsuccess?: (() => void) | null;
				onerror?: (() => void) | null;
			} = {};
			setTimeout(() => {
				if (!currentDb || currentDb.version !== version) {
					currentDb = new MockIDBDatabase(name, version);
					req.result = currentDb;
					if (req.onupgradeneeded) req.onupgradeneeded();
				} else {
					req.result = currentDb;
				}
				if (req.onsuccess) req.onsuccess();
			}, 0);
			return req;
		},
	};

	return { mockLocalStorage, mockIndexedDb };
}

describe("Web Offline TempIdResolver FIFO Chain, Delta Pull (sinceSeq + tombstones) & 4xx Quarantine (6G)", () => {
	const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
	const originalLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

	beforeEach(() => {
		resetOfflineDbConnection();
		const { mockLocalStorage, mockIndexedDb } = setupMockEnv();
		Object.defineProperty(globalThis, "localStorage", {
			value: mockLocalStorage,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "window", {
			value: {
				indexedDB: mockIndexedDb,
				localStorage: mockLocalStorage,
				location: { hostname: "clinic.local" },
			},
			configurable: true,
			writable: true,
		});
		syncEngine.resetCursors("org-web-chain-6g");
	});

	afterEach(() => {
		resetOfflineDbConnection();
		if (originalWindowDesc) {
			Object.defineProperty(globalThis, "window", originalWindowDesc);
		} else {
			delete (globalThis as { window?: unknown }).window;
		}
		if (originalLocalStorageDesc) {
			Object.defineProperty(globalThis, "localStorage", originalLocalStorageDesc);
		}
	});

	it("1. Drains out-of-order chain Patient(tmp)->Visit(tmp)->ToothChart(tmp)->Invoice(tmp) atomically and pulls sinceSeq + tombstones", async () => {
		const orgId = "org-web-chain-6g";
		const tmpPatientId = "tmp_pat_web_1";
		const tmpVisitId = "tmp_vis_web_1";
		const tmpToothId = "tmp_tooth_web_1";
		const tmpInvoiceId = "tmp_inv_web_1";

		const realPatUuid = generateUuidV7(1_760_300_000_001);
		const realVisUuid = generateUuidV7(1_760_300_000_002);
		const realToothUuid = generateUuidV7(1_760_300_000_003);
		const realInvUuid = generateUuidV7(1_760_300_000_004);
		const deletedStalePatId = generateUuidV7(1_760_300_000_009);

		await cachePatientCard({
			patientId: deletedStalePatId,
			organizationId: orgId,
			personalInfo: { fullName: "Удаляемый Офлайн Пациент" },
		});
		await savePatientClinicalCache(`patient_${deletedStalePatId}`, "patient", deletedStalePatId, { id: deletedStalePatId }, orgId);
		assert.ok(await getCachedPatientCard(deletedStalePatId, orgId));

		// Enqueue deliberately out-of-order: Invoice first, Patient last
		await enqueueOfflineMutation({
			entityType: "patient_invoice",
			entityId: tmpInvoiceId,
			action: "create",
			payload: { patientId: tmpPatientId, visitId: tmpVisitId, totalKopecks: 750_000 },
			organizationId: orgId,
		});
		await enqueueOfflineMutation({
			entityType: "odontogram_state",
			entityId: tmpToothId,
			action: "create",
			payload: { patientId: tmpPatientId, visitId: tmpVisitId, toothNumber: 36, state: "caries" },
			organizationId: orgId,
		});
		await enqueueOfflineMutation({
			entityType: "visit",
			entityId: tmpVisitId,
			action: "create",
			payload: { patientId: tmpPatientId, complaints: "Боль в 36" },
			organizationId: orgId,
		});
		await enqueueOfflineMutation({
			entityType: "patient",
			entityId: tmpPatientId,
			action: "create",
			payload: { fullName: "Воронов Алексей Игоревич" },
			organizationId: orgId,
		});

		const pushedEnvelopes: Array<{ entityKind: string; entityId: string; payload: Record<string, unknown>; payloadHash: string }> = [];
		const pullUrls: string[] = [];

		const mockFetch: typeof fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.includes("/api/sync/pull")) {
				pullUrls.push(url);
				return new Response(
					JSON.stringify({
						serverTime: "2026-12-14T11:00:00.000Z",
						latestSeq: 42,
						latestSeqId: 42,
						hasMore: false,
						patients: [
							{ id: realPatUuid, organizationId: orgId, fullName: "Воронов Алексей Игоревич" },
						],
						visits: [],
						visitDiaries: [],
						payments: [],
						appointments: [],
						toothStates: [],
						invoices: [],
						tombstones: [
							{
								id: "tomb-1",
								entityKind: "patient",
								entityId: deletedStalePatId,
								deletedAt: "2026-12-14T10:59:59.000Z",
								seqId: 41,
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}

			const body = JSON.parse(String(init?.body || "{}")) as {
				syncBatchId: string;
				mutations: Array<{
					mutationId: string;
					idempotencyKey: string;
					entityKind: string;
					entityId: string;
					payload: Record<string, unknown>;
					payloadHash: string;
				}>;
			};
			assert.equal(body.mutations.length, 1, "Chain drain must execute topologically 1-by-1");
			const mut = body.mutations[0];
			assert.ok(mut);
			assert.equal(mut.payloadHash, computePayloadHash(mut.payload), "Rewritten payloadHash must match payload");
			pushedEnvelopes.push(mut);

			const tempMap: Record<string, string> = {};
			let resolvedEntityId = mut.entityId;
			if (mut.entityId === tmpPatientId) {
				resolvedEntityId = realPatUuid;
				tempMap[tmpPatientId] = realPatUuid;
			} else if (mut.entityId === tmpVisitId) {
				resolvedEntityId = realVisUuid;
				tempMap[tmpVisitId] = realVisUuid;
			} else if (mut.entityId === tmpToothId) {
				resolvedEntityId = realToothUuid;
				tempMap[tmpToothId] = realToothUuid;
			} else if (mut.entityId === tmpInvoiceId) {
				resolvedEntityId = realInvUuid;
				tempMap[tmpInvoiceId] = realInvUuid;
			}

			return new Response(
				JSON.stringify({
					syncBatchId: body.syncBatchId,
					processedCount: 1,
					appliedCount: 1,
					duplicateCount: 0,
					mergedCount: 0,
					rejectedCount: 0,
					resolvedTempIds: tempMap,
					results: [
						{
							mutationId: mut.mutationId,
							idempotencyKey: mut.idempotencyKey,
							status: "applied",
							entityKind: mut.entityKind,
							entityId: resolvedEntityId,
							resolvedEntityId,
							appliedAt: "2026-12-14T11:00:00.000Z",
						},
					],
					serverTime: "2026-12-14T11:00:00.000Z",
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const res1 = await syncEngine.syncBidirectional({
			organizationId: orgId,
			fetchImpl: mockFetch,
		});

		assert.equal(res1.pushedBatch.appliedCount, 4);
		assert.equal(res1.pushedBatch.failedCount, 0);
		const pushedKinds = pushedEnvelopes.map((e) => e.entityKind);
		assert.equal(pushedKinds[0], "patient", "Patient must resolve first");
		assert.equal(pushedKinds[1], "visit", "Visit must resolve right after Patient");
		assert.ok(
			pushedKinds.indexOf("odontogram_state") > pushedKinds.indexOf("visit") &&
				pushedKinds.indexOf("patient_invoice") > pushedKinds.indexOf("visit"),
			"Both odontogram_state and patient_invoice must wait until Visit resolves",
		);
		const visitPush = pushedEnvelopes.find((e) => e.entityKind === "visit");
		const toothPush = pushedEnvelopes.find((e) => e.entityKind === "odontogram_state");
		const invoicePush = pushedEnvelopes.find((e) => e.entityKind === "patient_invoice");
		assert.equal(visitPush?.payload.patientId, realPatUuid);
		assert.equal(toothPush?.payload.patientId, realPatUuid);
		assert.equal(toothPush?.payload.visitId, realVisUuid);
		assert.equal(invoicePush?.payload.patientId, realPatUuid);
		assert.equal(invoicePush?.payload.visitId, realVisUuid);

		assert.equal(res1.pulledChanges.latestSeqId, 42);
		assert.equal(res1.pulledChanges.tombstonesAppliedCount, 1);
		assert.equal(await getCachedPatientCard(deletedStalePatId, orgId), null);
		assert.equal(await getPatientClinicalCache(`patient_${deletedStalePatId}`), null);

		// Second pull must use sinceSeq=42 cursor
		await syncEngine.syncBidirectional({
			organizationId: orgId,
			fetchImpl: mockFetch,
		});
		assert.ok(pullUrls[1]?.includes("sinceSeq=42"), `Expected sinceSeq=42 in ${pullUrls[1]}`);
	});

	it("2. HTTP 409/422 routes parent to quarantine without clear() and blocks dependent tmp_* children", async () => {
		const orgId = "org-web-quarantine-6g";
		const tmpPat = "tmp_pat_quar_1";
		const tmpVisit = "tmp_vis_quar_1";

		const patMut = await enqueueOfflineMutation({
			entityType: "patient",
			entityId: tmpPat,
			action: "create",
			payload: { fullName: "" },
			organizationId: orgId,
		});
		const visitMut = await enqueueOfflineMutation({
			entityType: "visit",
			entityId: tmpVisit,
			action: "create",
			payload: { patientId: tmpPat, complaints: "Жалоба" },
			organizationId: orgId,
		});

		let pushCalls = 0;
		const mock409Fetch: typeof fetch = async () => {
			pushCalls++;
			return new Response(
				JSON.stringify({ message: "409 Conflict: duplicate clinical dossier" }),
				{ status: 409, headers: { "Content-Type": "application/json" } },
			);
		};

		const drainRes = await offlineSyncService.drainOutbox({
			organizationId: orgId,
			maxRetries: 3,
			fetchImpl: mock409Fetch,
		});

		// Non-retryable 409 must execute ONCE for parent and NEVER send blocked child
		assert.equal(pushCalls, 1);
		assert.equal(drainRes.appliedCount, 0);
		assert.ok((drainRes.quarantinedCount ?? 0) >= 2);

		// Quarantined items are NOT cleared from outbox
		await clearSyncedOfflineMutations();
		const patAfter = await getOfflineMutationById(patMut.mutationId);
		const visitAfter = await getOfflineMutationById(visitMut.mutationId);
		assert.equal(patAfter?.status, "quarantined");
		assert.ok(patAfter?.lastError?.includes("409"));
		assert.equal(visitAfter?.status, "quarantined");
		assert.equal(visitAfter?.blockedByMutationId, patMut.mutationId);
		assert.equal(visitAfter?.blockedByTempId, tmpPat);

		const pendingAfter = await getPendingOfflineMutations({ organizationId: orgId });
		assert.equal(pendingAfter.length, 0);

		const quarantinedList = await listQuarantinedOfflineMutations({ organizationId: orgId });
		assert.equal(quarantinedList.length, 2);
	});
});
