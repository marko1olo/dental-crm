import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { performance } from "node:perf_hooks";
import {
	applyOfflineSyncTombstones,
	cachePatientCardsBatch,
	cachePriceList804n,
	deleteCachedPatientCard,
	deleteCachedPriceListItems,
	resetOfflineDbConnection,
	searchCachedPatientCards,
	searchCachedPriceList804n,
	upsertCachedPriceListItems,
} from "../index";
import { UNSCOPED_OFFLINE_ORG_SCOPE } from "../../../lib/offlineOrgScopeConstants";
import {
	SqliteSearchEngine,
	resetSqliteSearchEngines,
} from "../sqliteWasm/sqliteSearchEngine";
import { createSqliteWorkerMessageHandler } from "../sqliteWasm/sqliteWorker";
import type {
	OpfsDirectoryHandleLike,
	OpfsFileHandleLike,
	OpfsStorageManagerLike,
	OpfsSyncAccessHandleLike,
	SqliteIndexedPatientRecord,
	SqliteIndexedServiceRecord,
} from "../sqliteWasm/types";

const LAST_NAMES = [
	"Иванов",
	"Петров",
	"Сидоров",
	"Смирнов",
	"Кузнецов",
	"Воронов",
	"Соколов",
	"Морозов",
	"Волков",
	"Лебедев",
	"Козлов",
	"Новиков",
	"Орлов",
	"Егоров",
	"Макаров",
	"Захаров",
	"Громов",
	"Беляев",
	"Медведев",
	"Калинин",
] as const;

const FIRST_NAMES = [
	"Алексей",
	"Дмитрий",
	"Сергей",
	"Андрей",
	"Елена",
	"Ольга",
	"Наталья",
	"Татьяна",
	"Ирина",
	"Анна",
	"Максим",
	"Артём",
	"Николай",
	"Екатерина",
	"Виктория",
] as const;

const MIDDLE_NAMES = [
	"Александрович",
	"Игоревич",
	"Сергеевич",
	"Владимирович",
	"Николаевич",
	"Алексеевна",
	"Дмитриевна",
	"Сергеевна",
	"Андреевна",
	"Викторовна",
] as const;

const SERVICE_PREFIXES = [
	"Восстановление зуба пломбой",
	"Эндодонтическое лечение канала",
	"Профессиональная гигиена полости рта",
	"Удаление постоянного зуба",
	"Внутрикостная дентальная имплантация",
	"Фиксация металлокерамической коронки",
	"Конусно-лучевая компьютерная томография",
	"Инфильтрационная анестезия препаратом",
	"Ультразвуковое удаление наддесневых отложений",
	"Реминерализующая терапия эмали",
] as const;

const SERVICE_CATEGORIES = [
	"Терапевтическая стоматология",
	"Эндодонтия",
	"Хирургия и имплантология",
	"Ортопедия",
	"Рентгенология",
	"Пародонтология",
] as const;

function generate50kPatients(orgId: string): SqliteIndexedPatientRecord[] {
	const list: SqliteIndexedPatientRecord[] = new Array(50_000);
	for (let i = 0; i < 50_000; i++) {
		const ln = LAST_NAMES[i % LAST_NAMES.length] ?? "Иванов";
		const fn = FIRST_NAMES[(i * 7) % FIRST_NAMES.length] ?? "Алексей";
		const mn = MIDDLE_NAMES[(i * 13) % MIDDLE_NAMES.length] ?? "Сергеевич";
		const numSuffix = String(100_000 + i).padStart(7, "0");
		const fullName =
			i === 37_421
				? "Калининградский Всеволод Святославович"
				: `${ln} ${fn} ${mn} #${i}`;
		const phone =
			i === 37_421
				? "+7 (915) 888-77-66"
				: `+7 (9${String(10 + (i % 89)).padStart(2, "0")}) ${numSuffix.slice(0, 3)}-${numSuffix.slice(3, 5)}-${numSuffix.slice(5, 7)}`;
		list[i] = {
			patientId: `pat-${i}`,
			organizationId: orgId,
			fullName,
			phone,
			birthDate: "1985-05-12",
		};
	}
	return list;
}

function generate10kServices(orgId: string): SqliteIndexedServiceRecord[] {
	const list: SqliteIndexedServiceRecord[] = new Array(10_000);
	for (let i = 0; i < 10_000; i++) {
		const prefix = SERVICE_PREFIXES[i % SERVICE_PREFIXES.length] ?? "Стоматологическая услуга";
		const category = SERVICE_CATEGORIES[i % SERVICE_CATEGORIES.length] ?? "Терапия";
		const major = String(10 + (i % 90)).padStart(2, "0");
		const minor = String(i).padStart(4, "0");
		const code804n =
			i === 7_777 ? "A16.07.054.999" : `A16.${major}.${minor}`;
		const name =
			i === 7_777
				? "Синус-лифтинг открытый с костной пластикой биоматериалом"
				: `${prefix} модификация ${i}`;
		list[i] = {
			id: `srv-${i}`,
			code804n,
			name,
			category,
			priceRub: 1500 + (i % 50) * 100,
			priceKopecks: (1500 + (i % 50) * 100) * 100,
			unit: "усл.",
			isActive: true,
			organizationId: orgId,
		};
	}
	return list;
}

class MockOpfsFileBuffer {
	public data = new Uint8Array(0);
	public flushCount = 0;
	public closed = false;

	public createSyncHandle(): OpfsSyncAccessHandleLike {
		this.closed = false;
		return {
			getSize: () => this.data.byteLength,
			read: (buffer, options) => {
				const at = options?.at ?? 0;
				const dst = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
				const available = Math.max(0, this.data.byteLength - at);
				const toCopy = Math.min(dst.byteLength, available);
				dst.set(this.data.subarray(at, at + toCopy), 0);
				return toCopy;
			},
			write: (buffer, options) => {
				const at = options?.at ?? 0;
				const src = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
				const needed = at + src.byteLength;
				if (needed > this.data.byteLength) {
					const grown = new Uint8Array(needed);
					grown.set(this.data, 0);
					this.data = grown;
				}
				this.data.set(src, at);
				return src.byteLength;
			},
			truncate: (newSize) => {
				if (newSize <= 0) {
					this.data = new Uint8Array(0);
					return;
				}
				if (newSize < this.data.byteLength) {
					this.data = this.data.slice(0, newSize);
				} else if (newSize > this.data.byteLength) {
					const grown = new Uint8Array(newSize);
					grown.set(this.data, 0);
					this.data = grown;
				}
			},
			flush: () => {
				this.flushCount++;
			},
			close: () => {
				this.closed = true;
			},
		};
	}
}

function createMockOpfsStorage(): {
	storageManager: OpfsStorageManagerLike;
	files: Map<string, MockOpfsFileBuffer>;
} {
	const files = new Map<string, MockOpfsFileBuffer>();

	const makeDir = (prefix: string): OpfsDirectoryHandleLike => ({
		getDirectoryHandle: async (name) => makeDir(`${prefix}${name}/`),
		getFileHandle: async (name) => {
			const fullKey = `${prefix}${name}`;
			let buf = files.get(fullKey);
			if (!buf) {
				buf = new MockOpfsFileBuffer();
				files.set(fullKey, buf);
			}
			const handle: OpfsFileHandleLike = {
				createSyncAccessHandle: async () => buf.createSyncHandle(),
			};
			return handle;
		},
	});

	return {
		storageManager: {
			getDirectory: async () => makeDir(""),
		},
		files,
	};
}

describe("H-66 OPFS + SQLite-WASM FTS Index (50,000 Patients + 10,000 Services 6G Benchmark)", () => {
	beforeEach(async () => {
		resetOfflineDbConnection();
		await resetSqliteSearchEngines();
	});

	afterEach(async () => {
		resetOfflineDbConnection();
		await resetSqliteSearchEngines();
	});

	it("1. Benchmarks 50,000 patients + 10,000 services over OPFS SyncAccessHandle with < 20ms search latency", async () => {
		const orgId = "org-bench-50k";
		const { storageManager, files } = createMockOpfsStorage();
		const engine = new SqliteSearchEngine({
			organizationId: orgId,
			preferWorker: false,
			storageManager,
			enableIdbFallback: false,
		});

		const initStats = await engine.init();
		assert.equal(initStats.backendMode, "opfs_sync_access_handle");
		assert.equal(initStats.opfsSupported, true);

		const patients = generate50kPatients(orgId);
		const services = generate10kServices(orgId);

		const patInsertRes = await engine.upsertPatients(patients);
		assert.equal(patInsertRes.upsertedCount, 50_000);
		assert.equal(patInsertRes.stats.patientsCount, 50_000);

		const srvInsertRes = await engine.upsertServices(services);
		assert.equal(srvInsertRes.upsertedCount, 10_000);
		assert.equal(srvInsertRes.stats.servicesCount, 10_000);

		// Warmup search JIT
		await engine.searchPatients("Калининградский", 20);
		await engine.searchServices("Синус-лифтинг", 20);

		// 1a. Search patient by Full Name (50,000 records, strict < 20 ms)
		const t0 = performance.now();
		const byName = await engine.searchPatients("Калининградский Всеволод", 20);
		const nameMs = performance.now() - t0;
		assert.equal(byName.length, 1);
		assert.equal(byName[0]?.patientId, "pat-37421");
		assert.ok(nameMs < 20, `Patient fullName search took ${nameMs.toFixed(2)}ms (expected < 20ms)`);

		// 1b. Search patient by Phone in normalized/8-prefix format (50,000 records, strict < 20 ms)
		const t1 = performance.now();
		const byPhone = await engine.searchPatients("89158887766", 20);
		const phoneMs = performance.now() - t1;
		assert.equal(byPhone.length, 1);
		assert.equal(byPhone[0]?.patientId, "pat-37421");
		assert.ok(phoneMs < 20, `Patient phone search took ${phoneMs.toFixed(2)}ms (expected < 20ms)`);

		// 1c. Search service by 804n code (10,000 records, strict < 20 ms)
		const t2 = performance.now();
		const byCode = await engine.searchServices("A16.07.054.999", 20);
		const codeMs = performance.now() - t2;
		assert.equal(byCode.length, 1);
		assert.equal(byCode[0]?.code804n, "A16.07.054.999");
		assert.ok(codeMs < 20, `Service code search took ${codeMs.toFixed(2)}ms (expected < 20ms)`);

		// 1d. Search service by Russian title (10,000 records, strict < 20 ms)
		const t3 = performance.now();
		const byTitle = await engine.searchServices("синус-лифтинг костной", 20);
		const titleMs = performance.now() - t3;
		assert.equal(byTitle.length, 1);
		assert.equal(byTitle[0]?.code804n, "A16.07.054.999");
		assert.ok(titleMs < 20, `Service title search took ${titleMs.toFixed(2)}ms (expected < 20ms)`);

		// Verify OPFS file persisted non-empty journal and survives reopen
		const opfsFile = Array.from(files.values())[0];
		assert.ok(opfsFile && opfsFile.data.byteLength > 100_000);
		await engine.close();

		const reopenedEngine = new SqliteSearchEngine({
			organizationId: orgId,
			preferWorker: false,
			storageManager,
			enableIdbFallback: false,
		});
		const reopenedStats = await reopenedEngine.init();
		assert.equal(reopenedStats.patientsCount, 50_000);
		assert.equal(reopenedStats.servicesCount, 10_000);

		const afterReopen = await reopenedEngine.searchPatients("Калининградский", 10);
		assert.equal(afterReopen.length, 1);
		assert.equal(afterReopen[0]?.patientId, "pat-37421");
		await reopenedEngine.close();
	});

	it("2. Incremental upsert & instant deletion via sync_tombstones yields 0 search hits", async () => {
		const orgId = "org-tombstone-6g";
		const { storageManager } = createMockOpfsStorage();
		const engine = new SqliteSearchEngine({
			organizationId: orgId,
			preferWorker: false,
			storageManager,
			enableIdbFallback: false,
		});
		await engine.init();

		await engine.upsertPatients([
			{
				patientId: "pat-del-1",
				fullName: "Уникальный Пациент Удаляемый",
				phone: "+7 (903) 555-44-33",
				organizationId: orgId,
			},
			{
				patientId: "pat-upd-2",
				fullName: "Старая Фамилия Борис",
				phone: "+7 (903) 111-22-33",
				organizationId: orgId,
			},
		]);
		await engine.upsertServices([
			{
				id: "srv-uuid-del-1",
				code804n: "A16.99.001",
				name: "Эксклюзивная услуга для удаления",
				priceRub: 4500,
				priceKopecks: 450_000,
				organizationId: orgId,
			},
		]);

		assert.equal((await engine.searchPatients("Уникальный Пациент", 10)).length, 1);
		assert.equal((await engine.searchServices("Эксклюзивная услуга", 10)).length, 1);

		// Incremental update replaces old surname
		await engine.upsertPatients([
			{
				patientId: "pat-upd-2",
				fullName: "Обновлённая Фамилия Борис",
				phone: "+7 (903) 111-22-99",
				organizationId: orgId,
			},
		]);
		assert.equal((await engine.searchPatients("Старая Фамилия", 10)).length, 0);
		assert.equal((await engine.searchPatients("Обновлённая Фамилия", 10)).length, 1);

		// Instant deletion via sync_tombstones (patient by patientId, service by uuid id)
		const delRes = await engine.deleteTombstones([
			{ entityKind: "patient", entityId: "pat-del-1" },
			{ entityKind: "service_catalog_item", entityId: "srv-uuid-del-1" },
		]);
		assert.equal(delRes.deletedCount, 2);
		assert.equal(delRes.stats.patientsCount, 1);
		assert.equal(delRes.stats.servicesCount, 0);

		assert.equal((await engine.searchPatients("Уникальный Пациент", 10)).length, 0);
		assert.equal((await engine.searchPatients("9035554433", 10)).length, 0);
		assert.equal((await engine.searchServices("A16.99.001", 10)).length, 0);
		assert.equal((await engine.searchServices("Эксклюзивная", 10)).length, 0);

		// Ensure tombstones persist across OPFS reopen
		await engine.close();
		const reopened = new SqliteSearchEngine({
			organizationId: orgId,
			preferWorker: false,
			storageManager,
			enableIdbFallback: false,
		});
		const reopenedStats = await reopened.init();
		assert.equal(reopenedStats.patientsCount, 1);
		assert.equal(reopenedStats.servicesCount, 0);
		assert.equal((await reopened.searchPatients("Уникальный Пациент", 10)).length, 0);
		assert.equal((await reopened.searchPatients("Обновлённая Фамилия", 10)).length, 1);
		await reopened.close();
	});

	it("3. Gracefully falls back to IDB and in-memory when navigator.storage.getDirectory / FileSystemDirectoryHandle is unavailable", async () => {
		const orgId = "org-safari-private-fallback";
		const engine = new SqliteSearchEngine({
			organizationId: orgId,
			preferWorker: false,
			storageManager: null,
			enableIdbFallback: false,
		});

		const stats = await engine.init();
		assert.equal(stats.opfsSupported, false);
		assert.equal(stats.backendMode, "memory_fallback");

		// Even when storageManager throws SecurityError (Safari Private / blocked OPFS)
		const throwingEngine = new SqliteSearchEngine({
			organizationId: `${orgId}-err`,
			preferWorker: false,
			storageManager: {
				getDirectory: async () => {
					throw new Error("SecurityError: OPFS is disabled in private mode");
				},
			},
			enableIdbFallback: false,
		});
		const errStats = await throwingEngine.init();
		assert.equal(errStats.opfsSupported, false);
		assert.equal(errStats.backendMode, "memory_fallback");

		await throwingEngine.upsertPatients([
			{
				patientId: "pat-fb-1",
				fullName: "Сафари Приватный Пациент",
				phone: "+7 (921) 333-22-11",
			},
		]);
		const found = await throwingEngine.searchPatients("Приватный", 10);
		assert.equal(found.length, 1);
		assert.equal(found[0]?.patientId, "pat-fb-1");

		await engine.close();
		await throwingEngine.close();

		// When OPFS is absent (no COOP/COEP) but IndexedDB is available -> idb_fallback persists across reopen
		const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
		const mockStores = new Map<string, Map<string, unknown>>();
		const mockIdb = {
			open: (name: string, version: number) => {
				const req: {
					result?: unknown;
					onupgradeneeded?: (() => void) | null;
					onsuccess?: (() => void) | null;
				} = {};
				setTimeout(() => {
					const db = {
						name,
						version,
						objectStoreNames: { contains: (s: string) => mockStores.has(s) },
						createObjectStore: (s: string) => {
							if (!mockStores.has(s)) mockStores.set(s, new Map());
							return { createIndex: () => {} };
						},
						transaction: (storeName: string | string[]) => {
							const targetName = Array.isArray(storeName) ? (storeName[0] ?? "") : storeName;
							const storeMap = mockStores.get(targetName) ?? new Map<string, unknown>();
							mockStores.set(targetName, storeMap);
							const tx: {
								oncomplete?: (() => void) | null;
								onerror?: (() => void) | null;
								objectStore: (s: string) => unknown;
							} = {
								objectStore: (s: string) => {
									const sMap = mockStores.get(s) ?? storeMap;
									return {
										put: (val: { cacheKey?: string }, explicitKey?: string) => {
											const key = explicitKey ?? String(val.cacheKey ?? "");
											sMap.set(key, JSON.parse(JSON.stringify(val)));
											setTimeout(() => tx.oncomplete?.(), 0);
											return { onsuccess: null, onerror: null };
										},
										get: (key: string) => {
											const getReq: { result?: unknown; onsuccess?: (() => void) | null; onerror?: null } = {};
											setTimeout(() => {
												const val = sMap.get(key);
												getReq.result = val ? JSON.parse(JSON.stringify(val)) : undefined;
												getReq.onsuccess?.();
											}, 0);
											return getReq;
										},
										delete: (key: string) => {
											sMap.delete(key);
											setTimeout(() => tx.oncomplete?.(), 0);
											return { onsuccess: null, onerror: null };
										},
									};
								},
							};
							return tx;
						},
						close: () => {},
					};
					req.result = db;
					req.onupgradeneeded?.();
					req.onsuccess?.();
				}, 0);
				return req;
			},
		};
		Object.defineProperty(globalThis, "window", {
			value: { indexedDB: mockIdb },
			configurable: true,
			writable: true,
		});

		try {
			resetOfflineDbConnection();
			const idbEngine = new SqliteSearchEngine({
				organizationId: `${orgId}-idb`,
				preferWorker: false,
				storageManager: null,
				enableIdbFallback: true,
			});
			const idbStats = await idbEngine.init();
			assert.equal(idbStats.opfsSupported, false);
			assert.equal(idbStats.backendMode, "idb_fallback");

			await idbEngine.upsertPatients([
				{
					patientId: "pat-idb-1",
					fullName: "Резервный Индексный Пациент",
					phone: "+7 (916) 444-55-66",
				},
			]);
			await idbEngine.flushIdbFallbackSnapshot();
			await idbEngine.close();

			const idbReopened = new SqliteSearchEngine({
				organizationId: `${orgId}-idb`,
				preferWorker: false,
				storageManager: null,
				enableIdbFallback: true,
			});
			const reopenedStats = await idbReopened.init();
			assert.equal(reopenedStats.backendMode, "idb_fallback");
			assert.equal(reopenedStats.patientsCount, 1);
			const idbHits = await idbReopened.searchPatients("Резервный", 10);
			assert.equal(idbHits.length, 1);
			assert.equal(idbHits[0]?.patientId, "pat-idb-1");
			await idbReopened.close();
		} finally {
			resetOfflineDbConnection();
			if (originalWindowDesc) {
				Object.defineProperty(globalThis, "window", originalWindowDesc);
			} else {
				delete (globalThis as { window?: unknown }).window;
			}
		}
	});

	it("4. Routes idbClinicalCache and idbCatalogsCache search at >= 2000 records and propagates sync_tombstones", async () => {
		const orgId = "org-idb-routing-6g";

		const patientCards = new Array(2_100).fill(null).map((_, i) => ({
			patientId: `route-pat-${i}`,
			organizationId: orgId,
			personalInfo: {
				fullName: i === 2_050 ? "Маршрутный Аркадий Львович" : `Тестовый Пациент ${i}`,
				phone: i === 2_050 ? "+7 (999) 765-43-21" : `+7 (900) 000-${String(i).padStart(4, "0")}`,
			},
		}));

		const insertedPatients = await cachePatientCardsBatch(patientCards, orgId);
		assert.equal(insertedPatients, 2_100);

		const patHits = await searchCachedPatientCards("Маршрутный Аркадий", orgId, 10);
		assert.equal(patHits.length, 1);
		assert.equal(patHits[0]?.patientId, "route-pat-2050");

		const serviceItems = new Array(2_050).fill(null).map((_, i) => ({
			code804n: i === 2_010 ? "A16.07.777.01" : `A16.01.${String(i).padStart(4, "0")}`,
			name: i === 2_010 ? "Керамическая вкладка E.max на зуб" : `Базовая манипуляция ${i}`,
			category: "Ортопедия",
			priceRub: 12000,
			priceKopecks: 1_200_000,
			isActive: true,
		}));

		await cachePriceList804n(serviceItems, orgId);
		const srvHits = await searchCachedPriceList804n("вкладка E.max", orgId, 10);
		assert.equal(srvHits.length, 1);
		assert.equal(srvHits[0]?.code804n, "A16.07.777.01");

		// Incremental pull upsert of a new service
		await upsertCachedPriceListItems(
			[
				{
					code804n: "A16.07.888.02",
					name: "Стеклоиономерная прокладка при глубоком кариесе",
					category: "Терапия",
					priceRub: 900,
					priceKopecks: 90_000,
				},
			],
			orgId,
		);
		const addedSrvHits = await searchCachedPriceList804n("A16.07.888.02", orgId, 10);
		assert.equal(addedSrvHits.length, 1);

		// Tombstone deletion removes patient & service immediately
		await deleteCachedPatientCard("route-pat-2050", orgId);
		assert.equal((await searchCachedPatientCards("Маршрутный Аркадий", orgId, 10)).length, 0);

		await deleteCachedPriceListItems(["A16.07.777.01"], orgId);
		assert.equal((await searchCachedPriceList804n("вкладка E.max", orgId, 10)).length, 0);

		await applyOfflineSyncTombstones(
			[{ entityKind: "service_catalog_item", entityId: "A16.07.888.02" }],
			orgId,
		);
		assert.equal((await searchCachedPriceList804n("A16.07.888.02", orgId, 10)).length, 0);
	});

	it("5. Worker handler never falls back to 'default' for missing or whitespace organizationId", async () => {
		const { storageManager, files } = createMockOpfsStorage();
		const handler = createSqliteWorkerMessageHandler({
			storageManager,
			workerActive: true,
		});

		const preInitStats = await handler({ type: "getStats" });
		assert.equal(preInitStats.kind, "stats");
		assert.equal(preInitStats.stats.organizationId, UNSCOPED_OFFLINE_ORG_SCOPE);
		assert.notEqual(preInitStats.stats.organizationId, "default");

		const emptyInit = await handler({ type: "init", organizationId: "" });
		assert.equal(emptyInit.kind, "stats");
		assert.equal(emptyInit.stats.organizationId, UNSCOPED_OFFLINE_ORG_SCOPE);
		assert.notEqual(emptyInit.stats.organizationId, "default");

		const wsInit = await handler({ type: "init", organizationId: "   " });
		assert.equal(wsInit.kind, "stats");
		assert.equal(wsInit.stats.organizationId, UNSCOPED_OFFLINE_ORG_SCOPE);

		const fileNames = Array.from(files.keys());
		assert.ok(fileNames.some((k) => k.endsWith(`dente_fts_${UNSCOPED_OFFLINE_ORG_SCOPE}.bin`)));
		assert.equal(fileNames.some((k) => k.endsWith("dente_fts_default.bin")), false);

		await handler({ type: "close" });
	});
});
