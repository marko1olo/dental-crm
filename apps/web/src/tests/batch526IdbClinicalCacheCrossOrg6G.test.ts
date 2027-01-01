import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
	cacheActiveSchedule,
	clearCachedActiveSchedules,
	getCachedActiveSchedule,
	getPatientClinicalCache,
	savePatientClinicalCache,
} from "../services/offline/storage/idbClinicalCache";
import { flushBatchedStoreWrites } from "../services/offline/storage/idbBatchBuffer";
import { resetOfflineDbConnection } from "../services/offline";
import { inMemoryClinicalCacheMap, inMemorySchedulesMap } from "../services/offline/storage/idbMemory";
import { LOCAL_STORAGE_CLINICAL_CACHE_PREFIX } from "../services/offline/storage/constants";

interface MockStoreData {
	keyPath: string;
	records: Map<string, Record<string, unknown>>;
}

function createMockIndexedDb() {
	let currentDb: MockDb | null = null;

	class MockTx {
		activeRequests = 0;
		oncomplete: (() => void) | null = null;
		onerror: ((err?: unknown) => void) | null = null;

		constructor(private readonly db: MockDb) {}

		private done() {
			this.activeRequests -= 1;
			if (this.activeRequests <= 0) {
				setTimeout(() => this.oncomplete?.(), 0);
			}
		}

		objectStore(name: string) {
			const store = this.db.stores.get(name);
			if (!store) throw new Error(`Missing store ${name}`);
			const wrap = (req: Record<string, unknown>, op: () => void) => {
				this.activeRequests += 1;
				setTimeout(() => {
					try {
						op();
						if (typeof req.onsuccess === "function") (req.onsuccess as () => void)();
					} catch (err) {
						req.error = err;
						if (typeof req.onerror === "function") (req.onerror as () => void)();
					} finally {
						this.done();
					}
				}, 0);
				return req;
			};

			return {
				put: (value: Record<string, unknown>) => {
					const key = String(value[store.keyPath]);
					const req: Record<string, unknown> = { result: key };
					return wrap(req, () => {
						store.records.set(key, JSON.parse(JSON.stringify(value)));
					});
				},
				get: (key: string) => {
					const req: Record<string, unknown> = {};
					return wrap(req, () => {
						const rec = store.records.get(key);
						req.result = rec ? JSON.parse(JSON.stringify(rec)) : undefined;
					});
				},
				getAll: () => {
					const req: Record<string, unknown> = {};
					return wrap(req, () => {
						req.result = Array.from(store.records.values()).map((r) => JSON.parse(JSON.stringify(r)));
					});
				},
				delete: (key: string) => {
					const req: Record<string, unknown> = { result: undefined };
					return wrap(req, () => {
						store.records.delete(key);
					});
				},
				clear: () => {
					const req: Record<string, unknown> = { result: undefined };
					return wrap(req, () => {
						store.records.clear();
					});
				},
				count: () => {
					const req: Record<string, unknown> = {};
					return wrap(req, () => {
						req.result = store.records.size;
					});
				},
				openCursor: () => {
					const entries = Array.from(store.records.entries());
					let idx = 0;
					const req: Record<string, unknown> = { result: null };
					const step = () => {
						this.activeRequests += 1;
						setTimeout(() => {
							try {
								if (idx >= entries.length) {
									req.result = null;
								} else {
									const [k, v] = entries[idx++]!;
									req.result = {
										key: k,
										value: JSON.parse(JSON.stringify(v)),
										delete: () => {
											store.records.delete(k);
										},
										continue: () => {
											step();
										},
									};
								}
								if (typeof req.onsuccess === "function") (req.onsuccess as () => void)();
							} catch (err) {
								req.error = err;
								if (typeof req.onerror === "function") (req.onerror as () => void)();
							} finally {
								this.done();
							}
						}, 0);
					};
					step();
					return req;
				},
			};
		}
	}

	class MockDb {
		stores = new Map<string, MockStoreData>();
		objectStoreNames = { contains: (name: string) => this.stores.has(name) };
		constructor(public readonly name: string, public readonly version: number) {}
		createObjectStore(name: string, opts?: { keyPath?: string }) {
			this.stores.set(name, { keyPath: opts?.keyPath ?? "", records: new Map() });
			return { createIndex: () => {} };
		}
		transaction() {
			return new MockTx(this);
		}
		close() {}
	}

	return {
		open: (name: string, version: number) => {
			const req: Record<string, unknown> = {};
			setTimeout(() => {
				if (!currentDb || currentDb.version !== version) {
					currentDb = new MockDb(name, version);
					req.result = currentDb;
					if (typeof req.onupgradeneeded === "function") (req.onupgradeneeded as () => void)();
				} else {
					req.result = currentDb;
				}
				if (typeof req.onsuccess === "function") (req.onsuccess as () => void)();
			}, 0);
			return req;
		},
	};
}

describe("Batch526 — IDB Clinical Cache Cross-Org Isolation", () => {
	const origIndexedDb = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
	const origLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	let lsMap = new Map<string, string>();

	beforeEach(async () => {
		lsMap = new Map<string, string>();
		const mockLs = {
			getItem: (key: string) => lsMap.get(key) ?? null,
			setItem: (key: string, value: string) => {
				lsMap.set(key, String(value));
			},
			removeItem: (key: string) => {
				lsMap.delete(key);
			},
			clear: () => {
				lsMap.clear();
			},
			key: (idx: number) => Array.from(lsMap.keys())[idx] ?? null,
			get length() {
				return lsMap.size;
			},
		};
		const mockIdb = createMockIndexedDb();
		Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: mockIdb });
		Object.defineProperty(globalThis, "localStorage", { configurable: true, value: mockLs });
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: { indexedDB: mockIdb, localStorage: mockLs },
		});
		resetOfflineDbConnection();
		inMemoryClinicalCacheMap.clear();
		inMemorySchedulesMap.clear();
		await clearCachedActiveSchedules();
	});

	afterEach(() => {
		resetOfflineDbConnection();
		if (origIndexedDb) Object.defineProperty(globalThis, "indexedDB", origIndexedDb);
		else delete (globalThis as Record<string, unknown>).indexedDB;
		if (origLocalStorage) Object.defineProperty(globalThis, "localStorage", origLocalStorage);
		else delete (globalThis as Record<string, unknown>).localStorage;
		if (origWindow) Object.defineProperty(globalThis, "window", origWindow);
		else delete (globalThis as Record<string, unknown>).window;
	});

	test("1. clearCachedActiveSchedules(orgA) deletes ONLY orgA rows in IDB and preserves orgB", async () => {
		await cacheActiveSchedule({
			date: "2027-01-10",
			organizationId: "org-alpha-526",
			appointments: [{ id: "apt-a1", patientName: "Пациент А" }],
		});
		await cacheActiveSchedule({
			date: "2027-01-10",
			organizationId: "org-beta-526",
			appointments: [{ id: "apt-b1", patientName: "Пациент Б" }],
		});
		await flushBatchedStoreWrites();

		const removed = await clearCachedActiveSchedules("org-alpha-526");
		assert.equal(removed, 1);

		// Wipe RAM maps so reads strictly verify what survived inside IndexedDB
		inMemorySchedulesMap.clear();
		const alphaAfter = await getCachedActiveSchedule("2027-01-10", "org-alpha-526");
		const betaAfter = await getCachedActiveSchedule("2027-01-10", "org-beta-526");
		assert.equal(alphaAfter, null, "org-alpha schedule must be deleted from IDB");
		assert.ok(betaAfter, "org-beta schedule MUST survive clearCachedActiveSchedules(org-alpha)");
		assert.equal(betaAfter.organizationId, "org-beta-526");
		assert.equal(betaAfter.appointments[0]?.id, "apt-b1");

		// Unscoped/empty orgId must fail closed (delete nothing)
		const noopRemoved = await clearCachedActiveSchedules("   ");
		assert.equal(noopRemoved, 0);
		assert.ok(await getCachedActiveSchedule("2027-01-10", "org-beta-526"));
	});

	test("2. getPatientClinicalCache enforces organizationId across RAM, IDB hydration, and localStorage", async () => {
		const sharedKey = "patient_shared_526";
		await savePatientClinicalCache(
			sharedKey,
			"patient",
			"pat-526",
			{ fullName: "Секретный Пациент А" },
			"org-alpha-526",
		);
		await flushBatchedStoreWrites();

		assert.deepEqual(
			await getPatientClinicalCache<{ fullName: string }>(sharedKey, "org-alpha-526"),
			{ fullName: "Секретный Пациент А" },
		);
		assert.equal(
			await getPatientClinicalCache(sharedKey, "org-beta-526"),
			null,
			"RAM hit must reject mismatched organizationId",
		);

		// Cold IDB hydration must reject wrong org and preserve organizationId in RAM
		inMemoryClinicalCacheMap.clear();
		assert.equal(
			await getPatientClinicalCache(sharedKey, "org-beta-526"),
			null,
			"IDB read must reject mismatched organizationId",
		);
		const hydrated = await getPatientClinicalCache<{ fullName: string }>(sharedKey, "org-alpha-526");
		assert.deepEqual(hydrated, { fullName: "Секретный Пациент А" });
		assert.equal(
			inMemoryClinicalCacheMap.get(sharedKey)?.organizationId,
			"org-alpha-526",
			"RAM hydration from IDB must preserve organizationId",
		);
		assert.equal(
			await getPatientClinicalCache(sharedKey, "org-beta-526"),
			null,
			"Post-hydration RAM hit must continue rejecting wrong organizationId",
		);

		// localStorage fallback must also enforce organizationId
		const lsKey = "patient_ls_only_526";
		lsMap.set(
			`${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}${lsKey}`,
			JSON.stringify({
				cacheKey: lsKey,
				entityKind: "patient",
				entityId: "ls-526",
				data: { fullName: "LS Пациент А" },
				cachedAtMs: Date.now(),
				cachedAtIso: new Date().toISOString(),
				organizationId: "org-alpha-526",
			}),
		);
		assert.equal(await getPatientClinicalCache(lsKey, "org-beta-526"), null);
		assert.deepEqual(await getPatientClinicalCache(lsKey, "org-alpha-526"), {
			fullName: "LS Пациент А",
		});
	});
});
