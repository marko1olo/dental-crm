/**
 * apps/web/src/lib/query/idbQueryPersister.ts
 *
 * Адаптер персистенции кэша React Query поверх нативного IDB-хранилища (Пакет F1-A).
 * Сохраняет только разрешённые ключи (schedule.range, catalogs.*, bootstrap)
 * с дебаунс-батчингом (защита HDD 5400 RPM) и поддержкой очистки при смене клиники.
 */

import type { Query, QueryClient, QueryKey } from "@tanstack/react-query";
import { clientLogger } from "../../services/logging/clientLogger.js";
import {
	OFFLINE_DB_NAME,
	OFFLINE_DB_VERSION,
	QUERY_CACHE_ENTRIES_STORE_NAME,
} from "../../services/offline/storage/constants.js";
import {
	isIndexedDbAvailable,
	openOfflineOutboxDb,
} from "../../services/offline/storage/idbDatabase.js";
import {
	extractOrgIdFromClinicQueryKey,
	isPersistableClinicQueryKey,
} from "./clinicQueryKeys.js";

export const QUERY_CACHE_IDB_NAME = OFFLINE_DB_NAME;
export const QUERY_CACHE_IDB_VERSION = OFFLINE_DB_VERSION;
export const QUERY_CACHE_STORE_NAME = QUERY_CACHE_ENTRIES_STORE_NAME;

export const DEFAULT_SCHEDULE_PERSIST_TTL_MS = 1000 * 60 * 60 * 12; // 12 часов
export const DEFAULT_CATALOG_PERSIST_TTL_MS = 1000 * 60 * 60 * 24; // 24 часа
export const DEFAULT_BOOTSTRAP_PERSIST_TTL_MS = 1000 * 60 * 60 * 6; // 6 часов
const DEFAULT_DEBOUNCE_WRITE_MS = 450;

export interface PersistedQueryRecord {
	readonly queryHash: string;
	readonly queryKey: QueryKey;
	readonly orgId: string;
	readonly data: unknown;
	readonly dataUpdatedAt: number;
	readonly expiresAt: number;
}

export interface MinimalIdbRequest<T = unknown> {
	readonly result: T;
	readonly error: { readonly message: string } | null;
	onsuccess: ((ev: Event) => void) | null;
	onerror: ((ev: Event) => void) | null;
}

export interface MinimalIdbObjectStore {
	createIndex?: (name: string, keyPath: string, options?: IDBIndexParameters) => unknown;
	put: (value: unknown) => MinimalIdbRequest<unknown>;
	getAll: () => MinimalIdbRequest<unknown>;
	delete: (key: string) => MinimalIdbRequest<unknown>;
	clear: () => MinimalIdbRequest<unknown>;
}

export interface MinimalIdbTransaction {
	readonly error: { readonly message: string } | null;
	oncomplete: ((ev: Event) => void) | null;
	onerror: ((ev: Event) => void) | null;
	onabort: ((ev: Event) => void) | null;
	objectStore: (name: string) => MinimalIdbObjectStore;
}

export interface MinimalIdbDatabase {
	readonly objectStoreNames: { contains: (name: string) => boolean };
	onversionchange: ((ev: IDBVersionChangeEvent) => void) | null;
	onclose: ((ev: Event) => void) | null;
	close: () => void;
	createObjectStore: (
		name: string,
		options?: IDBObjectStoreParameters,
	) => MinimalIdbObjectStore;
	transaction: (storeName: string, mode: IDBTransactionMode) => MinimalIdbTransaction;
}

export interface MinimalIdbOpenRequest {
	readonly result: MinimalIdbDatabase;
	readonly error: { readonly message: string } | null;
	onupgradeneeded: ((ev: IDBVersionChangeEvent) => void) | null;
	onsuccess: ((ev: Event) => void) | null;
	onerror: ((ev: Event) => void) | null;
	onblocked: ((ev: Event) => void) | null;
}

export interface MinimalIdbFactory {
	open: (name: string, version?: number) => MinimalIdbOpenRequest;
}

export interface IdbQueryPersisterOptions {
	readonly dbName?: string | undefined;
	readonly storeName?: string | undefined;
	readonly debounceMs?: number | undefined;
	readonly nowFn?: (() => number) | undefined;
	readonly idbFactory?: IDBFactory | MinimalIdbFactory | null | undefined;
	readonly memoryFallback?: Map<string, PersistedQueryRecord> | undefined;
}

export interface ClinicQueryPersister {
	readonly persistQuery: (query: Query<unknown, Error, unknown, QueryKey>) => Promise<void>;
	readonly persistClient: (client: QueryClient) => Promise<number>;
	readonly restoreClient: (client: QueryClient) => Promise<number>;
	readonly attachToQueryClient: (client: QueryClient) => () => void;
	readonly clearOrgQueries: (client: QueryClient, orgId: string) => Promise<number>;
	readonly clearAll: (client?: QueryClient) => Promise<void>;
	readonly flushPendingWrites: () => Promise<void>;
	readonly close: () => void;
}

function resolveDefaultIdbFactory(): IDBFactory | null {
	try {
		if (typeof window !== "undefined" && window.indexedDB && typeof window.indexedDB.open === "function") {
			return window.indexedDB;
		}
		if (
			typeof globalThis !== "undefined" &&
			"indexedDB" in globalThis &&
			globalThis.indexedDB &&
			typeof globalThis.indexedDB.open === "function"
		) {
			return globalThis.indexedDB;
		}
	} catch (error: unknown) {
		clientLogger.debug(
			"IDB storage unavailable for query persister",
			{ error: error instanceof Error ? error.message : String(error) },
			{ module: "QueryPersister" },
		);
	}
	return null;
}

function resolveTtlForKey(queryKey: readonly unknown[]): number {
	if (queryKey[1] === "static" || queryKey[2] === "catalog") {
		return DEFAULT_CATALOG_PERSIST_TTL_MS;
	}
	if (queryKey[2] === "bootstrap") {
		return DEFAULT_BOOTSTRAP_PERSIST_TTL_MS;
	}
	return DEFAULT_SCHEDULE_PERSIST_TTL_MS;
}

function isPersistedQueryRecord(value: unknown): value is PersistedQueryRecord {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}
	const queryHash = Reflect.get(value, "queryHash");
	const queryKey = Reflect.get(value, "queryKey");
	const orgId = Reflect.get(value, "orgId");
	const dataUpdatedAt = Reflect.get(value, "dataUpdatedAt");
	const expiresAt = Reflect.get(value, "expiresAt");
	return (
		typeof queryHash === "string" &&
		Array.isArray(queryKey) &&
		typeof orgId === "string" &&
		typeof dataUpdatedAt === "number" &&
		typeof expiresAt === "number"
	);
}

function wrapDomIdbRequest<T>(req: IDBRequest<T>): MinimalIdbRequest<unknown> {
	return {
		get result(): unknown {
			return req.result;
		},
		get error(): { readonly message: string } | null {
			return req.error ? { message: req.error.message } : null;
		},
		get onsuccess(): ((ev: Event) => void) | null {
			return null;
		},
		set onsuccess(handler: ((ev: Event) => void) | null) {
			req.onsuccess = handler;
		},
		get onerror(): ((ev: Event) => void) | null {
			return null;
		},
		set onerror(handler: ((ev: Event) => void) | null) {
			req.onerror = handler;
		},
	};
}

function wrapDomObjectStore(store: IDBObjectStore): MinimalIdbObjectStore {
	return {
		createIndex: (idxName: string, keyPath: string, idxOpts?: IDBIndexParameters) =>
			store.createIndex(idxName, keyPath, idxOpts),
		put: (value: unknown) => wrapDomIdbRequest(store.put(value)),
		getAll: () => wrapDomIdbRequest(store.getAll()),
		delete: (key: string) => wrapDomIdbRequest(store.delete(key)),
		clear: () => wrapDomIdbRequest(store.clear()),
	};
}

function wrapDomIdbDatabase(db: IDBDatabase): MinimalIdbDatabase {
	return {
		objectStoreNames: db.objectStoreNames,
		get onversionchange() {
			return null;
		},
		set onversionchange(handler: ((ev: IDBVersionChangeEvent) => void) | null) {
			db.onversionchange = handler;
		},
		get onclose() {
			return null;
		},
		set onclose(handler: ((ev: Event) => void) | null) {
			db.onclose = handler;
		},
		close: () => db.close(),
		createObjectStore: (name: string, opts?: IDBObjectStoreParameters): MinimalIdbObjectStore =>
			wrapDomObjectStore(db.createObjectStore(name, opts)),
		transaction: (storeName: string, mode: IDBTransactionMode): MinimalIdbTransaction => {
			const tx = db.transaction(storeName, mode);
			return {
				get error(): { readonly message: string } | null {
					return tx.error ? { message: tx.error.message } : null;
				},
				get oncomplete() {
					return null;
				},
				set oncomplete(handler: ((ev: Event) => void) | null) {
					tx.oncomplete = handler;
				},
				get onerror() {
					return null;
				},
				set onerror(handler: ((ev: Event) => void) | null) {
					tx.onerror = handler;
				},
				get onabort() {
					return null;
				},
				set onabort(handler: ((ev: Event) => void) | null) {
					tx.onabort = handler;
				},
				objectStore: (name: string): MinimalIdbObjectStore =>
					wrapDomObjectStore(tx.objectStore(name)),
			};
		},
	};
}

export function createIdbQueryPersister(
	options: IdbQueryPersisterOptions = {},
): ClinicQueryPersister {
	const dbName = options.dbName ?? QUERY_CACHE_IDB_NAME;
	const storeName = options.storeName ?? QUERY_CACHE_STORE_NAME;
	const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_WRITE_MS;
	const nowFn = options.nowFn ?? (() => Date.now());
	const memoryFallback = options.memoryFallback ?? new Map<string, PersistedQueryRecord>();

	let dbPromise: Promise<MinimalIdbDatabase | null> | null = null;
	let openedDb: MinimalIdbDatabase | null = null;
	let usesUnifiedDb = false;
	const pendingWrites = new Map<string, PersistedQueryRecord>();
	const pendingDeletes = new Set<string>();
	let flushTimer: ReturnType<typeof setTimeout> | null = null;

	function getFactory(): IDBFactory | MinimalIdbFactory | null {
		if (options.idbFactory !== undefined) {
			return options.idbFactory;
		}
		return resolveDefaultIdbFactory();
	}

	function openDb(): Promise<MinimalIdbDatabase | null> {
		if (options.idbFactory === undefined && options.dbName === undefined) {
			if (!isIndexedDbAvailable()) {
				return Promise.resolve(null);
			}
			usesUnifiedDb = true;
			return openOfflineOutboxDb()
				.then((db) => wrapDomIdbDatabase(db))
				.catch((error: unknown) => {
					clientLogger.warn(
						"Failed to open unified query cache store",
						{ error: error instanceof Error ? error.message : String(error) },
						{ module: "QueryPersister" },
					);
					return null;
				});
		}

		const factory = getFactory();
		if (!factory) {
			return Promise.resolve(null);
		}
		if (dbPromise) {
			return dbPromise;
		}

		dbPromise = new Promise<MinimalIdbDatabase | null>((resolve) => {
			try {
				const request = factory.open(dbName, QUERY_CACHE_IDB_VERSION);
				request.onupgradeneeded = () => {
					const db = request.result;
					if (!db.objectStoreNames.contains(storeName)) {
						const store = db.createObjectStore(storeName, { keyPath: "queryHash" });
						if (typeof store.createIndex === "function") {
							store.createIndex("orgId", "orgId", { unique: false });
							store.createIndex("expiresAt", "expiresAt", { unique: false });
						}
					}
				};
				request.onsuccess = () => {
					const db = request.result;
					openedDb = db;
					db.onversionchange = () => {
						db.close();
						openedDb = null;
						dbPromise = null;
					};
					db.onclose = () => {
						openedDb = null;
						dbPromise = null;
					};
					resolve(db);
				};
				request.onerror = () => {
					clientLogger.warn(
						"Failed to open query cache IDB store",
						{ error: request.error?.message ?? "unknown" },
						{ module: "QueryPersister" },
					);
					dbPromise = null;
					resolve(null);
				};
				request.onblocked = () => {
					dbPromise = null;
					resolve(null);
				};
			} catch (error: unknown) {
				clientLogger.warn(
					"Exception opening query cache IDB store",
					{ error: error instanceof Error ? error.message : String(error) },
					{ module: "QueryPersister" },
				);
				dbPromise = null;
				resolve(null);
			}
		});

		return dbPromise;
	}

	async function readAllRecords(): Promise<PersistedQueryRecord[]> {
		const db = await openDb();
		if (!db) {
			return Array.from(memoryFallback.values());
		}

		return new Promise<PersistedQueryRecord[]>((resolve) => {
			try {
				const tx = db.transaction(storeName, "readonly");
				const store = tx.objectStore(storeName);
				const req = store.getAll();
				req.onsuccess = () => {
					const rawList: unknown = req.result;
					if (!Array.isArray(rawList)) {
						resolve([]);
						return;
					}
					const valid: PersistedQueryRecord[] = [];
					for (const item of rawList) {
						if (isPersistedQueryRecord(item)) {
							valid.push(item);
						}
					}
					resolve(valid);
				};
				req.onerror = () => {
					clientLogger.warn(
						"Failed to read query cache entries from IDB store",
						{ error: req.error?.message ?? "unknown" },
						{ module: "QueryPersister" },
					);
					resolve(Array.from(memoryFallback.values()));
				};
			} catch (error: unknown) {
				clientLogger.warn(
					"IDB readonly transaction failed in query persister",
					{ error: error instanceof Error ? error.message : String(error) },
					{ module: "QueryPersister" },
				);
				resolve(Array.from(memoryFallback.values()));
			}
		});
	}

	async function flushPendingWrites(): Promise<void> {
		if (flushTimer) {
			clearTimeout(flushTimer);
			flushTimer = null;
		}
		if (pendingWrites.size === 0 && pendingDeletes.size === 0) {
			return;
		}

		const writesSnapshot = new Map(pendingWrites);
		const deletesSnapshot = new Set(pendingDeletes);
		pendingWrites.clear();
		pendingDeletes.clear();

		for (const key of deletesSnapshot) {
			memoryFallback.delete(key);
		}
		for (const [key, rec] of writesSnapshot) {
			memoryFallback.set(key, rec);
		}

		const db = await openDb();
		if (!db) {
			return;
		}

		await new Promise<void>((resolve) => {
			try {
				const tx = db.transaction(storeName, "readwrite");
				const store = tx.objectStore(storeName);
				for (const hash of deletesSnapshot) {
					store.delete(hash);
				}
				for (const record of writesSnapshot.values()) {
					store.put(record);
				}
				tx.oncomplete = () => resolve();
				tx.onerror = () => {
					clientLogger.warn(
						"Failed to flush query cache batch to IDB store",
						{ error: tx.error?.message ?? "unknown" },
						{ module: "QueryPersister" },
					);
					resolve();
				};
				tx.onabort = () => resolve();
			} catch (error: unknown) {
				clientLogger.warn(
					"IDB write batch failed in query persister",
					{ error: error instanceof Error ? error.message : String(error) },
					{ module: "QueryPersister" },
				);
				resolve();
			}
		});
	}

	function scheduleFlush(): void {
		if (flushTimer) return;
		if (debounceMs <= 0) {
			void flushPendingWrites();
			return;
		}
		flushTimer = setTimeout(() => {
			flushTimer = null;
			void flushPendingWrites();
		}, debounceMs);
		if (
			typeof flushTimer === "object" &&
			flushTimer !== null &&
			"unref" in flushTimer &&
			typeof flushTimer.unref === "function"
		) {
			flushTimer.unref();
		}
	}

	function buildRecordFromQuery(
		query: Query<unknown, Error, unknown, QueryKey>,
	): PersistedQueryRecord | null {
		if (query.state.status !== "success" || query.state.data === undefined) {
			return null;
		}
		if (!isPersistableClinicQueryKey(query.queryKey)) {
			return null;
		}
		const orgId = extractOrgIdFromClinicQueryKey(query.queryKey);
		if (!orgId) {
			return null;
		}
		const updatedAt = query.state.dataUpdatedAt || nowFn();
		const ttlMs = resolveTtlForKey(query.queryKey);
		return {
			queryHash: query.queryHash,
			queryKey: query.queryKey,
			orgId,
			data: query.state.data,
			dataUpdatedAt: updatedAt,
			expiresAt: updatedAt + ttlMs,
		};
	}

	async function persistQuery(
		query: Query<unknown, Error, unknown, QueryKey>,
	): Promise<void> {
		const record = buildRecordFromQuery(query);
		if (!record) return;
		pendingDeletes.delete(record.queryHash);
		pendingWrites.set(record.queryHash, record);
		await flushPendingWrites();
	}

	async function persistClient(client: QueryClient): Promise<number> {
		const allQueries = client.getQueryCache().getAll();
		let persisted = 0;
		for (const query of allQueries) {
			const record = buildRecordFromQuery(query);
			if (record) {
				pendingDeletes.delete(record.queryHash);
				pendingWrites.set(record.queryHash, record);
				persisted += 1;
			}
		}
		await flushPendingWrites();
		return persisted;
	}

	async function restoreClient(client: QueryClient): Promise<number> {
		const records = await readAllRecords();
		const now = nowFn();
		let restored = 0;
		let expiredFound = false;

		for (const record of records) {
			if (!isPersistableClinicQueryKey(record.queryKey)) {
				continue;
			}
			if (record.expiresAt <= now) {
				pendingDeletes.add(record.queryHash);
				expiredFound = true;
				continue;
			}
			const existingState = client.getQueryState(record.queryKey);
			if (existingState && existingState.dataUpdatedAt >= record.dataUpdatedAt) {
				continue;
			}
			client.setQueryData(record.queryKey, record.data, {
				updatedAt: record.dataUpdatedAt,
			});
			restored += 1;
		}

		if (expiredFound) {
			scheduleFlush();
		}
		return restored;
	}

	function attachToQueryClient(client: QueryClient): () => void {
		const unsubscribe = client.getQueryCache().subscribe((event) => {
			if (!event?.query) return;
			if (!isPersistableClinicQueryKey(event.query.queryKey)) return;

			if (event.type === "removed") {
				pendingWrites.delete(event.query.queryHash);
				pendingDeletes.add(event.query.queryHash);
				scheduleFlush();
				return;
			}

			if (event.type === "updated" && event.action.type === "success") {
				const record = buildRecordFromQuery(event.query);
				if (record) {
					pendingDeletes.delete(record.queryHash);
					pendingWrites.set(record.queryHash, record);
					scheduleFlush();
				}
			}
		});

		return () => {
			unsubscribe();
			if (flushTimer) {
				clearTimeout(flushTimer);
				flushTimer = null;
			}
		};
	}

	async function clearOrgQueries(client: QueryClient, orgId: string): Promise<number> {
		const normalizedOrgId = orgId.trim();
		if (!normalizedOrgId) return 0;

		client.removeQueries({ queryKey: ["clinic", normalizedOrgId] });

		for (const [hash, rec] of pendingWrites.entries()) {
			if (rec.orgId === normalizedOrgId) {
				pendingWrites.delete(hash);
			}
		}

		const records = await readAllRecords();
		let deletedCount = 0;
		for (const rec of records) {
			if (rec.orgId === normalizedOrgId) {
				pendingDeletes.add(rec.queryHash);
				deletedCount += 1;
			}
		}
		await flushPendingWrites();
		return deletedCount;
	}

	async function clearAll(client?: QueryClient): Promise<void> {
		if (client) {
			client.clear();
		}
		pendingWrites.clear();
		pendingDeletes.clear();
		memoryFallback.clear();

		const db = await openDb();
		if (!db) return;

		await new Promise<void>((resolve) => {
			try {
				const tx = db.transaction(storeName, "readwrite");
				tx.objectStore(storeName).clear();
				tx.oncomplete = () => resolve();
				tx.onerror = () => resolve();
				tx.onabort = () => resolve();
			} catch (error: unknown) {
				clientLogger.warn(
					"Failed to clear query cache IDB store",
					{ error: error instanceof Error ? error.message : String(error) },
					{ module: "QueryPersister" },
				);
				resolve();
			}
		});
	}

	function close(): void {
		if (flushTimer) {
			clearTimeout(flushTimer);
			flushTimer = null;
		}
		if (!usesUnifiedDb && openedDb) {
			openedDb.close();
			openedDb = null;
		}
		dbPromise = null;
	}

	return {
		persistQuery,
		persistClient,
		restoreClient,
		attachToQueryClient,
		clearOrgQueries,
		clearAll,
		flushPendingWrites,
		close,
	};
}
