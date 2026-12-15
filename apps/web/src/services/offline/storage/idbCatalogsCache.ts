import { logger } from "../../../utils/logger";
import type { SqliteSearchEngine } from "../sqliteWasm/sqliteSearchEngine";
import { SQLITE_SEARCH_ROUTING_THRESHOLD } from "../sqliteWasm/types";
import {
	DEFAULT_ICD10_DICTIONARY_ID,
	ICD10_CACHE_STORE_NAME,
	LOCAL_STORAGE_ICD10_PREFIX,
	LOCAL_STORAGE_ODONTOGRAM_PREFIX,
	LOCAL_STORAGE_PRICELIST_PREFIX,
	ODONTOGRAM_CACHE_STORE_NAME,
	PRICELIST_CACHE_STORE_NAME,
	resolveActiveOfflineOrgScope,
} from "./constants";
import { queueBatchedStorePut } from "./idbBatchBuffer";
import { withIdbTransactionRetry } from "./idbDatabase";
import {
	getFromLocalStorageSafe,
	parseJsonNonBlocking,
} from "./idbLocalStorageFallback";
import {
	inMemoryIcd10Map,
	inMemoryOdontogramsMap,
	inMemoryPriceListsMap,
	registerOfflineMemoryResetter,
	setBoundedInMemoryMap,
} from "./idbMemory";
import type {
	CachedIcd10Dictionary,
	CachedOdontogram,
	CachedOdontogramTooth,
	CachedPriceList804n,
	Icd10DictionaryItem,
	PriceList804nItem,
} from "./types";

const knownServicesCountByOrg = new Map<string, number>();
const sqliteServicesActiveOrgs = new Set<string>();
let sqliteModulePromise: Promise<typeof import("../sqliteWasm/sqliteSearchEngine")> | null = null;

function loadSqliteSearchEngineModule(): Promise<typeof import("../sqliteWasm/sqliteSearchEngine")> {
	if (!sqliteModulePromise) {
		sqliteModulePromise = import("../sqliteWasm/sqliteSearchEngine");
	}
	return sqliteModulePromise;
}

registerOfflineMemoryResetter(() => {
	knownServicesCountByOrg.clear();
	sqliteServicesActiveOrgs.clear();
	if (sqliteModulePromise) {
		void sqliteModulePromise
			.then((mod) => mod.resetSqliteSearchEngines())
			.catch((err: unknown) => {
				logger.debug("[OfflineStorage] Resetting SQLite service search engines skipped:", err);
			});
	}
});

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCachedOdontogram(value: unknown): value is CachedOdontogram {
	return isRecord(value) && typeof value.patientId === "string" && Array.isArray(value.teeth);
}

function isCachedPriceList804n(value: unknown): value is CachedPriceList804n {
	return isRecord(value) && typeof value.catalogKey === "string" && Array.isArray(value.items);
}

function isCachedIcd10Dictionary(value: unknown): value is CachedIcd10Dictionary {
	return isRecord(value) && typeof value.dictionaryKey === "string" && Array.isArray(value.items);
}

async function getInitializedServicesEngine(orgKey: string): Promise<SqliteSearchEngine> {
	const mod = await loadSqliteSearchEngineModule();
	const engine = mod.getSqliteSearchEngine(orgKey);
	await engine.init();
	return engine;
}

function shouldUseSqliteForServices(orgKey: string): boolean {
	if (sqliteServicesActiveOrgs.has(orgKey)) return true;
	const count = knownServicesCountByOrg.get(orgKey) ?? 0;
	return count >= SQLITE_SEARCH_ROUTING_THRESHOLD;
}

// ─────────────────────────────────────────────────────────────────────────────
// 12. Odontograms & Tooth Surface Maps Offline IndexedDB Cache
// ─────────────────────────────────────────────────────────────────────────────

export async function cacheOdontogramState(params: {
	patientId: string;
	organizationId?: string | undefined;
	teeth: CachedOdontogramTooth[];
	adultMode?: boolean | undefined;
}): Promise<CachedOdontogram> {
	const nowMs = Date.now();
	const record: CachedOdontogram = {
		patientId: params.patientId,
		organizationId: params.organizationId,
		teeth: params.teeth,
		adultMode: params.adultMode !== undefined ? params.adultMode : true,
		cachedAt: new Date(nowMs).toISOString(),
		cachedAtMs: nowMs,
	};

	setBoundedInMemoryMap(inMemoryOdontogramsMap, params.patientId, record);

	queueBatchedStorePut({
		storeName: ODONTOGRAM_CACHE_STORE_NAME,
		key: params.patientId,
		record,
		localStorageKey: `${LOCAL_STORAGE_ODONTOGRAM_PREFIX}${params.patientId}`,
		serializedValue: JSON.stringify(record),
	});

	return record;
}

export async function getCachedOdontogramState(
	patientId: string,
	organizationId?: string | undefined,
): Promise<CachedOdontogram | null> {
	// 1. Fast L1 In-Memory RAM hit (0 ms, zero 5400 RPM HDD seek)
	const mem = inMemoryOdontogramsMap.get(patientId);
	if (mem) {
		if (!organizationId || !mem.organizationId || mem.organizationId === organizationId) {
			return mem;
		}
	}

	let idbResult: CachedOdontogram | null = null;
	try {
		idbResult = await withIdbTransactionRetry(async (db) => {
			if (!db.objectStoreNames.contains(ODONTOGRAM_CACHE_STORE_NAME)) return null;
			return new Promise<CachedOdontogram | null>((resolve, reject) => {
				const tx = db.transaction(ODONTOGRAM_CACHE_STORE_NAME, "readonly");
				const store = tx.objectStore(ODONTOGRAM_CACHE_STORE_NAME);
				const req = store.get(patientId);
				req.onsuccess = () => {
					const raw: unknown = req.result;
					resolve(isCachedOdontogram(raw) ? raw : null);
				};
				req.onerror = () => reject(req.error);
			});
		});
	} catch (err: unknown) {
		logger.warn(`[OfflineStorage] Failed to read cached odontogram from IDB for ${patientId}:`, err);
	}

	if (idbResult) {
		if (!organizationId || !idbResult.organizationId || idbResult.organizationId === organizationId) {
			setBoundedInMemoryMap(inMemoryOdontogramsMap, patientId, idbResult);
			return idbResult;
		}
	}

	const rawLocal = getFromLocalStorageSafe(`${LOCAL_STORAGE_ODONTOGRAM_PREFIX}${patientId}`);
	if (rawLocal) {
		try {
			const parsed: unknown = await parseJsonNonBlocking<CachedOdontogram>(rawLocal);
			if (isCachedOdontogram(parsed)) {
				if (!organizationId || !parsed.organizationId || parsed.organizationId === organizationId) {
					setBoundedInMemoryMap(inMemoryOdontogramsMap, patientId, parsed);
					return parsed;
				}
			}
		} catch (err: unknown) {
			logger.warn(`[OfflineStorage] Failed to parse cached odontogram from localStorage for ${patientId}:`, err);
		}
	}

	return null;
}

export async function updateCachedToothSurface(
	patientId: string,
	toothNumber: number,
	surface: string,
	condition: string,
	organizationId?: string | undefined,
): Promise<CachedOdontogram> {
	const current = (await getCachedOdontogramState(patientId, organizationId)) || {
		patientId,
		organizationId,
		teeth: [],
		adultMode: true,
		cachedAt: new Date().toISOString(),
		cachedAtMs: Date.now(),
	};

	const teeth = [...current.teeth];
	const existingIdx = teeth.findIndex((t) => t.toothNumber === toothNumber);
	const nowIso = new Date().toISOString();
	const existingTooth = existingIdx >= 0 ? teeth[existingIdx] : undefined;

	if (existingTooth) {
		const currentSurfaces = new Set(existingTooth.surfaces || []);
		if (surface) currentSurfaces.add(surface);

		teeth[existingIdx] = {
			...existingTooth,
			statusCode: condition || existingTooth.statusCode,
			surfaces: Array.from(currentSurfaces),
			updatedAt: nowIso,
		};
	} else {
		teeth.push({
			toothNumber,
			statusCode: condition,
			surfaces: surface ? [surface] : [],
			updatedAt: nowIso,
		});
	}

	return cacheOdontogramState({
		patientId,
		organizationId,
		teeth,
		adultMode: current.adultMode,
	});
}

// ─────────────────────────────────────────────────────────────────────────────
// 13. Order 804n Pricelist Offline IndexedDB Cache (+ OPFS/FTS >= 2000 Routing)
// ─────────────────────────────────────────────────────────────────────────────

export async function cachePriceList804n(
	items: PriceList804nItem[],
	organizationId?: string | undefined,
	version = "1.0",
): Promise<CachedPriceList804n> {
	const orgKey = resolveActiveOfflineOrgScope(organizationId);
	const catalogKey = `pricelist_804n_${orgKey}`;
	const nowMs = Date.now();
	const normalizedItems = Array.isArray(items) ? items : [];
	const record: CachedPriceList804n = {
		catalogKey,
		organizationId,
		version,
		items: normalizedItems,
		cachedAt: new Date(nowMs).toISOString(),
		cachedAtMs: nowMs,
	};

	knownServicesCountByOrg.set(orgKey, normalizedItems.length);
	setBoundedInMemoryMap(inMemoryPriceListsMap, catalogKey, record);

	if (normalizedItems.length >= SQLITE_SEARCH_ROUTING_THRESHOLD || sqliteServicesActiveOrgs.has(orgKey)) {
		sqliteServicesActiveOrgs.add(orgKey);
		queueBatchedStorePut({
			storeName: PRICELIST_CACHE_STORE_NAME,
			key: catalogKey,
			record,
		});
		const engine = await getInitializedServicesEngine(orgKey);
		await engine.upsertServices(
			normalizedItems.map((item) => ({
				...item,
				organizationId: orgKey,
			})),
		);
		return record;
	}

	queueBatchedStorePut({
		storeName: PRICELIST_CACHE_STORE_NAME,
		key: catalogKey,
		record,
		localStorageKey: `${LOCAL_STORAGE_PRICELIST_PREFIX}${catalogKey}`,
		serializedValue: JSON.stringify(record),
	});

	return record;
}

export async function upsertCachedPriceListItems(
	items: ReadonlyArray<PriceList804nItem & { readonly id?: string | undefined; readonly title?: string | undefined }>,
	organizationId?: string | undefined,
): Promise<number> {
	if (items.length === 0) return 0;
	const orgKey = resolveActiveOfflineOrgScope(organizationId);
	const existing = shouldUseSqliteForServices(orgKey) ? null : await getCachedPriceList804n(organizationId);
	const existingCount = existing?.items.length ?? (knownServicesCountByOrg.get(orgKey) ?? 0);
	const willExceedThreshold =
		shouldUseSqliteForServices(orgKey) ||
		items.length >= SQLITE_SEARCH_ROUTING_THRESHOLD ||
		existingCount + items.length >= SQLITE_SEARCH_ROUTING_THRESHOLD;

	if (willExceedThreshold) {
		const wasActive = sqliteServicesActiveOrgs.has(orgKey);
		sqliteServicesActiveOrgs.add(orgKey);
		const engine = await getInitializedServicesEngine(orgKey);
		if (!wasActive && existing && existing.items.length > 0) {
			await engine.upsertServices(
				existing.items.map((item) => ({ ...item, organizationId: orgKey })),
			);
		}
		const res = await engine.upsertServices(
			items.map((item) => ({ ...item, organizationId: orgKey })),
		);
		knownServicesCountByOrg.set(orgKey, res.stats.servicesCount);
		return res.upsertedCount;
	}

	const mergedByCode = new Map<string, PriceList804nItem>();
	for (const prev of existing?.items ?? []) {
		mergedByCode.set(prev.code804n, prev);
	}
	for (const nextItem of items) {
		mergedByCode.set(nextItem.code804n, nextItem);
	}
	await cachePriceList804n(Array.from(mergedByCode.values()), organizationId, existing?.version);
	return items.length;
}

export async function deleteCachedPriceListItems(
	entityIds: readonly string[],
	organizationId?: string | undefined,
): Promise<number> {
	const normalizedIds = entityIds.map((id) => id.trim()).filter(Boolean);
	if (normalizedIds.length === 0) return 0;

	const idSet = new Set(normalizedIds);
	let deletedTotal = 0;

	if (organizationId !== undefined) {
		const orgKey = resolveActiveOfflineOrgScope(organizationId);
		if (sqliteServicesActiveOrgs.has(orgKey) || sqliteModulePromise !== null) {
			const engine = await getInitializedServicesEngine(orgKey);
			const res = await engine.deleteTombstones(
				normalizedIds.map((entityId) => ({
					entityKind: "service_catalog_item",
					entityId,
				})),
			);
			knownServicesCountByOrg.set(orgKey, res.stats.servicesCount);
			deletedTotal += res.deletedCount;
		}
	} else if (sqliteModulePromise !== null) {
		const mod = await loadSqliteSearchEngineModule();
		const tombstones = normalizedIds.map((entityId) => ({
			entityKind: "service_catalog_item",
			entityId,
		}));
		for (const engine of mod.getActiveSqliteSearchEngines()) {
			const res = await engine.deleteTombstones(tombstones);
			deletedTotal += res.deletedCount;
		}
	}

	for (const [catalogKey, cached] of Array.from(inMemoryPriceListsMap.entries())) {
		if (organizationId && cached.organizationId && cached.organizationId !== organizationId) {
			continue;
		}
		const filtered = cached.items.filter((item) => !idSet.has(item.code804n));
		if (filtered.length !== cached.items.length) {
			deletedTotal += cached.items.length - filtered.length;
			const updatedRecord: CachedPriceList804n = {
				...cached,
				items: filtered,
				cachedAt: new Date().toISOString(),
				cachedAtMs: Date.now(),
			};
			setBoundedInMemoryMap(inMemoryPriceListsMap, catalogKey, updatedRecord);
			const orgKey = resolveActiveOfflineOrgScope(cached.organizationId ?? organizationId);
			knownServicesCountByOrg.set(orgKey, filtered.length);
			queueBatchedStorePut({
				storeName: PRICELIST_CACHE_STORE_NAME,
				key: catalogKey,
				record: updatedRecord,
				...(filtered.length < SQLITE_SEARCH_ROUTING_THRESHOLD
					? {
							localStorageKey: `${LOCAL_STORAGE_PRICELIST_PREFIX}${catalogKey}`,
							serializedValue: JSON.stringify(updatedRecord),
						}
					: {}),
			});
		}
	}

	return deletedTotal;
}

export async function getCachedPriceList804n(
	organizationId?: string | undefined,
): Promise<CachedPriceList804n | null> {
	const orgKey = resolveActiveOfflineOrgScope(organizationId);
	const catalogKey = `pricelist_804n_${orgKey}`;

	// 1. Fast L1 In-Memory RAM hit (0 ms, zero 5400 RPM HDD seek)
	const mem = inMemoryPriceListsMap.get(catalogKey);
	if (mem) return mem;

	let idbResult: CachedPriceList804n | null = null;
	try {
		idbResult = await withIdbTransactionRetry(async (db) => {
			if (!db.objectStoreNames.contains(PRICELIST_CACHE_STORE_NAME)) return null;
			return new Promise<CachedPriceList804n | null>((resolve, reject) => {
				const tx = db.transaction(PRICELIST_CACHE_STORE_NAME, "readonly");
				const store = tx.objectStore(PRICELIST_CACHE_STORE_NAME);
				const req = store.get(catalogKey);
				req.onsuccess = () => {
					const raw: unknown = req.result;
					resolve(isCachedPriceList804n(raw) ? raw : null);
				};
				req.onerror = () => reject(req.error);
			});
		});
	} catch (err: unknown) {
		logger.warn(`[OfflineStorage] Failed to read cached pricelist from IDB for ${catalogKey}:`, err);
	}

	if (idbResult) {
		knownServicesCountByOrg.set(orgKey, idbResult.items.length);
		setBoundedInMemoryMap(inMemoryPriceListsMap, catalogKey, idbResult);
		return idbResult;
	}

	const rawLocal = getFromLocalStorageSafe(`${LOCAL_STORAGE_PRICELIST_PREFIX}${catalogKey}`);
	if (rawLocal) {
		try {
			const parsed: unknown = await parseJsonNonBlocking<CachedPriceList804n>(rawLocal);
			if (isCachedPriceList804n(parsed)) {
				knownServicesCountByOrg.set(orgKey, parsed.items.length);
				setBoundedInMemoryMap(inMemoryPriceListsMap, catalogKey, parsed);
				return parsed;
			}
		} catch (err: unknown) {
			logger.warn(`[OfflineStorage] Failed to parse cached pricelist from local storage for ${catalogKey}:`, err);
		}
	}

	return null;
}

export async function searchCachedPriceList804n(
	query: string,
	organizationId?: string | undefined,
	limit?: number | undefined,
): Promise<PriceList804nItem[]> {
	const orgKey = resolveActiveOfflineOrgScope(organizationId);
	if (shouldUseSqliteForServices(orgKey)) {
		const engine = await getInitializedServicesEngine(orgKey);
		return engine.searchServices(query, limit ?? 50);
	}

	const catalog = await getCachedPriceList804n(organizationId);
	if (!catalog || !Array.isArray(catalog.items)) return [];

	if (catalog.items.length >= SQLITE_SEARCH_ROUTING_THRESHOLD) {
		sqliteServicesActiveOrgs.add(orgKey);
		const engine = await getInitializedServicesEngine(orgKey);
		await engine.upsertServices(
			catalog.items.map((item) => ({ ...item, organizationId: orgKey })),
		);
		return engine.searchServices(query, limit ?? 50);
	}

	const q = (query || "").trim().toLowerCase();
	if (!q) {
		return limit !== undefined ? catalog.items.slice(0, limit) : catalog.items;
	}

	const matched = catalog.items.filter((item) => {
		const codeMatch = item.code804n && item.code804n.toLowerCase().includes(q);
		const nameMatch = item.name && item.name.toLowerCase().includes(q);
		const catMatch = item.category && item.category.toLowerCase().includes(q);
		return Boolean(codeMatch || nameMatch || catMatch);
	});
	return limit !== undefined ? matched.slice(0, limit) : matched;
}

// ─────────────────────────────────────────────────────────────────────────────
// 14. ICD-10 Clinical Diagnosis Catalog Offline IndexedDB Cache
// ─────────────────────────────────────────────────────────────────────────────

export async function cacheIcd10Dictionary(
	items: Icd10DictionaryItem[],
	dictionaryKey = DEFAULT_ICD10_DICTIONARY_ID,
): Promise<CachedIcd10Dictionary> {
	const nowMs = Date.now();
	const record: CachedIcd10Dictionary = {
		dictionaryKey,
		items: Array.isArray(items) ? items : [],
		cachedAt: new Date(nowMs).toISOString(),
		cachedAtMs: nowMs,
	};

	setBoundedInMemoryMap(inMemoryIcd10Map, dictionaryKey, record);

	queueBatchedStorePut({
		storeName: ICD10_CACHE_STORE_NAME,
		key: dictionaryKey,
		record,
		localStorageKey: `${LOCAL_STORAGE_ICD10_PREFIX}${dictionaryKey}`,
		serializedValue: JSON.stringify(record),
	});

	return record;
}

export async function getCachedIcd10Dictionary(
	dictionaryKey = DEFAULT_ICD10_DICTIONARY_ID,
): Promise<CachedIcd10Dictionary | null> {
	// 1. Fast L1 In-Memory RAM hit (0 ms, zero 5400 RPM HDD seek)
	const mem = inMemoryIcd10Map.get(dictionaryKey);
	if (mem) return mem;

	let idbResult: CachedIcd10Dictionary | null = null;
	try {
		idbResult = await withIdbTransactionRetry(async (db) => {
			if (!db.objectStoreNames.contains(ICD10_CACHE_STORE_NAME)) return null;
			return new Promise<CachedIcd10Dictionary | null>((resolve, reject) => {
				const tx = db.transaction(ICD10_CACHE_STORE_NAME, "readonly");
				const store = tx.objectStore(ICD10_CACHE_STORE_NAME);
				const req = store.get(dictionaryKey);
				req.onsuccess = () => {
					const raw: unknown = req.result;
					resolve(isCachedIcd10Dictionary(raw) ? raw : null);
				};
				req.onerror = () => reject(req.error);
			});
		});
	} catch (err: unknown) {
		logger.warn(`[OfflineStorage] Failed to read cached ICD-10 dictionary from IDB for ${dictionaryKey}:`, err);
	}

	if (idbResult) {
		setBoundedInMemoryMap(inMemoryIcd10Map, dictionaryKey, idbResult);
		return idbResult;
	}

	const rawLocal = getFromLocalStorageSafe(`${LOCAL_STORAGE_ICD10_PREFIX}${dictionaryKey}`);
	if (rawLocal) {
		try {
			const parsed: unknown = await parseJsonNonBlocking<CachedIcd10Dictionary>(rawLocal);
			if (isCachedIcd10Dictionary(parsed)) {
				setBoundedInMemoryMap(inMemoryIcd10Map, dictionaryKey, parsed);
				return parsed;
			}
		} catch (err: unknown) {
			logger.warn(`[OfflineStorage] Failed to parse cached ICD-10 dictionary from localStorage for ${dictionaryKey}:`, err);
		}
	}

	return null;
}

export async function searchCachedIcd10Dictionary(
	query: string,
	dictionaryKey = DEFAULT_ICD10_DICTIONARY_ID,
): Promise<Icd10DictionaryItem[]> {
	const dict = await getCachedIcd10Dictionary(dictionaryKey);
	if (!dict || !Array.isArray(dict.items)) return [];

	const q = (query || "").trim().toLowerCase();
	if (!q) return dict.items;

	return dict.items.filter((item) => {
		const codeMatch = item.code && item.code.toLowerCase().includes(q);
		const nameMatch = item.name && item.name.toLowerCase().includes(q);
		const catMatch = item.category && item.category.toLowerCase().includes(q);
		return Boolean(codeMatch || nameMatch || catMatch);
	});
}
