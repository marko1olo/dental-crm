import { logger } from "../../../utils/logger";
import type { PatientIndexInput, SqliteSearchEngine } from "../sqliteWasm/sqliteSearchEngine";
import {
	SQLITE_SEARCH_ROUTING_THRESHOLD,
	type SqliteTombstoneInput,
} from "../sqliteWasm/types";
import {
	CLINICAL_CACHE_STORE_NAME,
	LOCAL_STORAGE_CLINICAL_CACHE_PREFIX,
	LOCAL_STORAGE_PATIENTS_PREFIX,
	LOCAL_STORAGE_SCHEDULES_PREFIX,
	PATIENTS_CACHE_STORE_NAME,
	resolveActiveOfflineOrgScope,
	SCHEDULES_CACHE_STORE_NAME,
	UNSCOPED_OFFLINE_ORG_SCOPE,
	isNonPiiClinicalCacheKey,
} from "./constants";
import { queueBatchedStorePut } from "./idbBatchBuffer";
import { deleteCachedPriceListItems } from "./idbCatalogsCache";
import { isIndexedDbAvailable, withIdbTransactionRetry } from "./idbDatabase";
import {
	getFromLocalStorageSafe,
	parseJsonNonBlocking,
	removeFromLocalStorageSafe,
	removeLocalStorageClinicalCache,
	saveLocalStorageClinicalCache,
	saveToLocalStorageSafe,
} from "./idbLocalStorageFallback";
import {
	inMemoryClinicalCacheMap,
	inMemoryPatientsMap,
	inMemorySchedulesMap,
	registerOfflineMemoryResetter,
	setBoundedInMemoryMap,
} from "./idbMemory";
import type {
	CachedActiveSchedule,
	CachedPatientCard,
	PatientClinicalCacheRecord,
} from "./types";

export { removeLocalStorageClinicalCache, saveLocalStorageClinicalCache };

const knownPatientIdsByOrg = new Map<string, Set<string>>();
const sqlitePatientsActiveOrgs = new Set<string>();
let sqliteModulePromise: Promise<typeof import("../sqliteWasm/sqliteSearchEngine")> | null = null;

function loadSqliteSearchEngineModule(): Promise<typeof import("../sqliteWasm/sqliteSearchEngine")> {
	if (!sqliteModulePromise) {
		sqliteModulePromise = import("../sqliteWasm/sqliteSearchEngine");
	}
	return sqliteModulePromise;
}

registerOfflineMemoryResetter(() => {
	knownPatientIdsByOrg.clear();
	sqlitePatientsActiveOrgs.clear();
	if (sqliteModulePromise) {
		void sqliteModulePromise
			.then((mod) => mod.resetSqliteSearchEngines())
			.catch((err: unknown) => {
				logger.debug("[OfflineStorage] Resetting SQLite patient search engines skipped:", err);
			});
	}
});

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function matchesExactOrganizationId(
	itemOrgId: string | undefined,
	requestedOrgId: string | undefined,
): boolean {
	if (requestedOrgId === undefined) return true;
	const req = requestedOrgId.trim();
	if (!req || req === UNSCOPED_OFFLINE_ORG_SCOPE) return false;
	const item = typeof itemOrgId === "string" ? itemOrgId.trim() : "";
	return item === req;
}

function isCachedActiveSchedule(value: unknown): value is CachedActiveSchedule {
	return (
		isRecord(value) &&
		typeof value.scheduleKey === "string" &&
		typeof value.date === "string" &&
		Array.isArray(value.appointments)
	);
}

function isCachedPatientCard(value: unknown): value is CachedPatientCard {
	return (
		isRecord(value) &&
		typeof value.patientId === "string" &&
		isRecord(value.personalInfo) &&
		typeof value.personalInfo.fullName === "string"
	);
}

function trackPatientId(orgScope: string, patientId: string): number {
	if (sqlitePatientsActiveOrgs.has(orgScope)) {
		return SQLITE_SEARCH_ROUTING_THRESHOLD;
	}
	let set = knownPatientIdsByOrg.get(orgScope);
	if (!set) {
		set = new Set();
		knownPatientIdsByOrg.set(orgScope, set);
	}
	set.add(patientId);
	const count = set.size;
	if (count >= SQLITE_SEARCH_ROUTING_THRESHOLD) {
		sqlitePatientsActiveOrgs.add(orgScope);
		knownPatientIdsByOrg.delete(orgScope);
	}
	return count;
}

async function getInitializedPatientsEngine(orgScope: string): Promise<SqliteSearchEngine> {
	const mod = await loadSqliteSearchEngineModule();
	const engine = mod.getSqliteSearchEngine(orgScope);
	await engine.init();
	return engine;
}

function shouldUseSqliteForPatients(orgScope: string): boolean {
	if (sqlitePatientsActiveOrgs.has(orgScope)) return true;
	const knownCount = knownPatientIdsByOrg.get(orgScope)?.size ?? 0;
	return knownCount >= SQLITE_SEARCH_ROUTING_THRESHOLD;
}

function normalizeClinicalSearchText(raw: string): string {
	return raw.trim().toLowerCase().replace(/ё/g, "е");
}

function extractClinicalPhoneDigits(raw: string): string {
	let out = "";
	for (let i = 0; i < raw.length; i++) {
		const code = raw.charCodeAt(i);
		if (code >= 48 && code <= 57) {
			out += raw[i] ?? "";
		}
	}
	return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// 9. Patient Data Fast Cache in IndexedDB (Zero Blank Screen / Instant Offline Retrieval)
// ─────────────────────────────────────────────────────────────────────────────

export function getLocalStorageClinicalCache<T>(
	cacheKey: string,
	organizationId?: string | undefined,
): PatientClinicalCacheRecord<T> | null {
	const raw = getFromLocalStorageSafe(`${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}${cacheKey}`);
	if (!raw) return null;
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object") return null;
		const record = parsed as PatientClinicalCacheRecord<T>;
		if (!matchesExactOrganizationId(record.organizationId, organizationId)) {
			return null;
		}
		return record;
	} catch (err: unknown) {
		logger.warn(`[OfflineStorage] Failed to parse localStorage clinical cache for ${cacheKey}:`, err);
		return null;
	}
}

/**
 * Сохранение снапшота данных пациента (карточка 043/у, визиты, одонтограмма, план лечения) в быстрый IndexedDB кэш
 */
export async function savePatientClinicalCache<T = unknown>(
	cacheKey: string,
	entityKind: string,
	entityId: string,
	data: T,
	organizationId?: string | undefined,
): Promise<PatientClinicalCacheRecord<T>> {
	const nowMs = Date.now();
	const record: PatientClinicalCacheRecord<T> = {
		cacheKey,
		entityKind,
		entityId,
		data,
		cachedAtMs: nowMs,
		cachedAtIso: new Date(nowMs).toISOString(),
		organizationId,
	};

	// 1. L1 Instant 0ms RAM cache hit
	setBoundedInMemoryMap(inMemoryClinicalCacheMap, cacheKey, record);

	// 2. Queue for coalesced batched write to IndexedDB / localStorage (Low-Spec HDD Saver)
	queueBatchedStorePut({
		storeName: CLINICAL_CACHE_STORE_NAME,
		key: cacheKey,
		record,
		localStorageKey: `${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}${record.cacheKey}`,
		serializedValue: JSON.stringify(record),
	});

	return record;
}

/**
 * Загрузка снапшота данных пациента из быстрого IndexedDB кэша (< 500 мс холодный старт)
 */
export async function getPatientClinicalCache<T = unknown>(
	cacheKey: string,
	organizationId?: string | undefined,
): Promise<T | null> {
	// 1. L1 In-Memory fast RAM hit (0 ms, zero 5400 RPM HDD disk seek)
	const memRecord = inMemoryClinicalCacheMap.get(cacheKey) as PatientClinicalCacheRecord<T> | undefined;
	if (
		memRecord?.data !== undefined &&
		memRecord?.data !== null &&
		matchesExactOrganizationId(memRecord.organizationId, organizationId)
	) {
		return memRecord.data;
	}

	let idbRecord: PatientClinicalCacheRecord<T> | null = null;
	try {
		idbRecord = await withIdbTransactionRetry(async (db) => {
			return new Promise<PatientClinicalCacheRecord<T> | null>((resolve, reject) => {
				const tx = db.transaction(CLINICAL_CACHE_STORE_NAME, "readonly");
				const store = tx.objectStore(CLINICAL_CACHE_STORE_NAME);
				const req = store.get(cacheKey);
				req.onsuccess = () => {
					const result = req.result as PatientClinicalCacheRecord<T> | undefined;
					resolve(result && isRecord(result) ? result : null);
				};
				req.onerror = () =>
					reject(req.error ?? new Error("Failed to read clinical cache from IDB"));
			});
		});
	} catch (err: unknown) {
		logger.warn(`[OfflineStorage] Failed to read clinical cache from IDB for ${cacheKey}, falling back to localStorage:`, err);
	}

	if (
		idbRecord?.data !== undefined &&
		idbRecord?.data !== null &&
		matchesExactOrganizationId(idbRecord.organizationId, organizationId)
	) {
		const hydratedRecord: PatientClinicalCacheRecord<unknown> = {
			cacheKey: typeof idbRecord.cacheKey === "string" ? idbRecord.cacheKey : cacheKey,
			entityKind: typeof idbRecord.entityKind === "string" ? idbRecord.entityKind : "clinical",
			entityId: typeof idbRecord.entityId === "string" ? idbRecord.entityId : cacheKey,
			data: idbRecord.data,
			cachedAtMs: typeof idbRecord.cachedAtMs === "number" ? idbRecord.cachedAtMs : Date.now(),
			cachedAtIso:
				typeof idbRecord.cachedAtIso === "string"
					? idbRecord.cachedAtIso
					: new Date().toISOString(),
			...(idbRecord.organizationId !== undefined
				? { organizationId: idbRecord.organizationId }
				: {}),
		};
		setBoundedInMemoryMap(inMemoryClinicalCacheMap, cacheKey, hydratedRecord);
		return idbRecord.data;
	}

	const localRecord = getLocalStorageClinicalCache<T>(cacheKey, organizationId);
	if (localRecord?.data !== undefined && localRecord?.data !== null) {
		setBoundedInMemoryMap(inMemoryClinicalCacheMap, cacheKey, localRecord);
		return localRecord.data;
	}

	return null;
}

/**
 * Получение всех закэшированных записей по типу сущности (например 'patient', 'visit', 'treatment_plan')
 */
export async function listPatientClinicalCache<T = unknown>(
	entityKind?: string,
	organizationId?: string,
): Promise<Array<PatientClinicalCacheRecord<T>>> {
	let all: Array<PatientClinicalCacheRecord<T>> = [];
	try {
		all = await withIdbTransactionRetry(async (db) => {
			return new Promise<Array<PatientClinicalCacheRecord<T>>>((resolve, reject) => {
				const tx = db.transaction(CLINICAL_CACHE_STORE_NAME, "readonly");
				const store = tx.objectStore(CLINICAL_CACHE_STORE_NAME);
				const req = store.getAll();
				req.onsuccess = () => {
					const list = (req.result as Array<PatientClinicalCacheRecord<T>>) || [];
					resolve(list);
				};
				req.onerror = () =>
					reject(req.error ?? new Error("Failed to list clinical cache from IDB"));
			});
		});
	} catch (err: unknown) {
		logger.warn("[OfflineStorage] Failed to list clinical cache from IDB, falling back to memory:", err);
		const memRecords = Array.from(inMemoryClinicalCacheMap.values()) as Array<PatientClinicalCacheRecord<T>>;
		all = memRecords;
	}

	return all.filter((item) => {
		if (entityKind && item.entityKind !== entityKind) return false;
		if (!matchesExactOrganizationId(item.organizationId, organizationId)) return false;
		return true;
	});
}

function parseTombstoneFromCacheKey(cacheKey: string): SqliteTombstoneInput | null {
	const prefixes = [
		"patient_",
		"patient_administrative_profile_",
		"service_catalog_item_",
		"service_item_",
		"pricelist_804n_",
	];
	for (const prefix of prefixes) {
		if (cacheKey.startsWith(prefix)) {
			const entityId = cacheKey.slice(prefix.length).trim();
			if (!entityId) return null;
			return {
				entityKind: prefix.slice(0, -1),
				entityId,
			};
		}
	}
	return null;
}

/**
 * Выборочная очистка всех PHI-записей из RAM-кэша и IndexedDB `clinical_cache`
 * при выходе клиники или смене организации (152-ФЗ). Работает по строгому whitelist:
 * сохраняет только не-PII справочники (`pricelist*`, `service_catalog*`, `icd10*`)
 * и НЕ затрагивает store `mutations` (`dente_clinic_outbox_v1`).
 */
export async function purgePatientClinicalCacheFromIdb(): Promise<number> {
	let deletedCount = 0;
	for (const key of Array.from(inMemoryClinicalCacheMap.keys())) {
		if (!isNonPiiClinicalCacheKey(key)) {
			inMemoryClinicalCacheMap.delete(key);
			deletedCount += 1;
		}
	}

	if (!isIndexedDbAvailable()) {
		return deletedCount;
	}

	try {
		const idbDeleted = await withIdbTransactionRetry(async (db) => {
			if (!db.objectStoreNames.contains(CLINICAL_CACHE_STORE_NAME)) return 0;
			return new Promise<number>((resolve, reject) => {
				const tx = db.transaction(CLINICAL_CACHE_STORE_NAME, "readwrite");
				const store = tx.objectStore(CLINICAL_CACHE_STORE_NAME);
				const req = store.getAllKeys();
				let removed = 0;
				req.onsuccess = () => {
					const keys = Array.isArray(req.result) ? req.result : [];
					for (const rawKey of keys) {
						if (typeof rawKey === "string" && !isNonPiiClinicalCacheKey(rawKey)) {
							store.delete(rawKey);
							removed += 1;
						}
					}
				};
				req.onerror = () => reject(req.error ?? new Error("Failed to scan clinical cache keys during logout purge"));
				tx.oncomplete = () => resolve(removed);
				tx.onerror = () => reject(tx.error ?? new Error("Failed to purge PHI clinical cache keys from IDB"));
			});
		});
		deletedCount += idbDeleted;
	} catch (err: unknown) {
		logger.warn("[OfflineStorage] Failed to purge PHI keys from IDB clinical_cache:", err);
	}

	return deletedCount;
}

/**
 * Удаление записи клинического кэша
 */
export async function deletePatientClinicalCache(
	cacheKey: string,
	organizationId?: string | undefined,
): Promise<void> {
	inMemoryClinicalCacheMap.delete(cacheKey);
	removeLocalStorageClinicalCache(cacheKey);
	try {
		await withIdbTransactionRetry(async (db) => {
			return new Promise<void>((resolve, reject) => {
				const tx = db.transaction(CLINICAL_CACHE_STORE_NAME, "readwrite");
				const store = tx.objectStore(CLINICAL_CACHE_STORE_NAME);
				const req = store.delete(cacheKey);
				req.onsuccess = () => resolve();
				req.onerror = () =>
					reject(req.error ?? new Error("Failed to delete clinical cache from IDB"));
			});
		});
	} catch (err) {
		logger.warn(`[OfflineStorage] Failed to delete clinical cache for ${cacheKey}`, err);
	}

	if (sqliteModulePromise !== null) {
		const tombstone = parseTombstoneFromCacheKey(cacheKey);
		if (tombstone) {
			try {
				const mod = await loadSqliteSearchEngineModule();
				if (organizationId !== undefined) {
					const orgScope = resolveActiveOfflineOrgScope(organizationId);
					const engine = mod.getSqliteSearchEngine(orgScope);
					await engine.deleteTombstones([tombstone]);
				} else {
					for (const engine of mod.getActiveSqliteSearchEngines()) {
						await engine.deleteTombstones([tombstone]);
					}
				}
			} catch (sqliteErr: unknown) {
				logger.warn(`[OfflineStorage] Failed to delete tombstone ${cacheKey} from SQLite index:`, sqliteErr);
			}
		}
	}
}

// ─────────────────────────────────────────────────────────────────────────────
// 10. Active Schedules Offline IndexedDB Cache
// ─────────────────────────────────────────────────────────────────────────────

export async function cacheActiveSchedule(params: {
	date: string;
	organizationId?: string | undefined;
	appointments: Array<Record<string, unknown>>;
	scheduleKey?: string | undefined;
}): Promise<CachedActiveSchedule> {
	const orgKey = resolveActiveOfflineOrgScope(params.organizationId);
	const scheduleKey = params.scheduleKey || `schedule_${orgKey}_${params.date}`;
	const nowMs = Date.now();
	const record: CachedActiveSchedule = {
		scheduleKey,
		date: params.date,
		organizationId: params.organizationId,
		appointments: params.appointments,
		cachedAt: new Date(nowMs).toISOString(),
		cachedAtMs: nowMs,
	};

	setBoundedInMemoryMap(inMemorySchedulesMap, scheduleKey, record);

	queueBatchedStorePut({
		storeName: SCHEDULES_CACHE_STORE_NAME,
		key: scheduleKey,
		record,
		localStorageKey: `${LOCAL_STORAGE_SCHEDULES_PREFIX}${scheduleKey}`,
		serializedValue: JSON.stringify(record),
	});

	return record;
}

export async function getCachedActiveSchedule(
	date: string,
	organizationId?: string | undefined,
): Promise<CachedActiveSchedule | null> {
	const orgKey = resolveActiveOfflineOrgScope(organizationId);
	const scheduleKey = `schedule_${orgKey}_${date}`;

	// 1. Fast L1 In-Memory RAM hit (0 ms, zero 5400 RPM HDD seek)
	const mem = inMemorySchedulesMap.get(scheduleKey);
	if (mem && matchesExactOrganizationId(mem.organizationId, organizationId)) {
		return mem;
	}

	let idbResult: CachedActiveSchedule | null = null;
	try {
		idbResult = await withIdbTransactionRetry(async (db) => {
			if (!db.objectStoreNames.contains(SCHEDULES_CACHE_STORE_NAME)) return null;
			return new Promise<CachedActiveSchedule | null>((resolve, reject) => {
				const tx = db.transaction(SCHEDULES_CACHE_STORE_NAME, "readonly");
				const store = tx.objectStore(SCHEDULES_CACHE_STORE_NAME);
				const req = store.get(scheduleKey);
				req.onsuccess = () => {
					const raw: unknown = req.result;
					resolve(isCachedActiveSchedule(raw) ? raw : null);
				};
				req.onerror = () => reject(req.error);
			});
		});
	} catch (err: unknown) {
		logger.warn("[OfflineStorage] Failed to read cached schedule from IDB:", err);
	}

	if (idbResult && matchesExactOrganizationId(idbResult.organizationId, organizationId)) {
		setBoundedInMemoryMap(inMemorySchedulesMap, scheduleKey, idbResult);
		return idbResult;
	}

	const rawLocal = getFromLocalStorageSafe(`${LOCAL_STORAGE_SCHEDULES_PREFIX}${scheduleKey}`);
	if (rawLocal) {
		try {
			const parsed: unknown = await parseJsonNonBlocking(rawLocal);
			if (
				isCachedActiveSchedule(parsed) &&
				matchesExactOrganizationId(parsed.organizationId, organizationId)
			) {
				setBoundedInMemoryMap(inMemorySchedulesMap, scheduleKey, parsed);
				return parsed;
			}
		} catch (err: unknown) {
			logger.warn("[OfflineStorage] Failed to parse schedule from local storage:", err);
		}
	}

	return null;
}

export async function listCachedActiveSchedules(
	organizationId?: string | undefined,
): Promise<CachedActiveSchedule[]> {
	let list: CachedActiveSchedule[] = [];
	try {
		list = await withIdbTransactionRetry(async (db) => {
			if (!db.objectStoreNames.contains(SCHEDULES_CACHE_STORE_NAME)) return [];
			return new Promise<CachedActiveSchedule[]>((resolve, reject) => {
				const tx = db.transaction(SCHEDULES_CACHE_STORE_NAME, "readonly");
				const store = tx.objectStore(SCHEDULES_CACHE_STORE_NAME);
				const req = store.getAll();
				req.onsuccess = () => {
					const raw: unknown = req.result;
					resolve(Array.isArray(raw) ? raw.filter(isCachedActiveSchedule) : []);
				};
				req.onerror = () => reject(req.error);
			});
		});
	} catch (err: unknown) {
		logger.warn("[OfflineStorage] Failed to list cached schedules from IDB, falling back to memory:", err);
		list = Array.from(inMemorySchedulesMap.values());
	}

	if (list.length === 0) {
		list = Array.from(inMemorySchedulesMap.values());
	}

	return list.filter((item) => matchesExactOrganizationId(item.organizationId, organizationId));
}

export async function clearCachedActiveSchedules(
	organizationId?: string | undefined,
): Promise<number> {
	const targetOrgId = organizationId === undefined ? undefined : organizationId.trim();
	if (targetOrgId !== undefined && (!targetOrgId || targetOrgId === UNSCOPED_OFFLINE_ORG_SCOPE)) {
		return 0;
	}

	const deletedKeys = new Set<string>();
	for (const [key, item] of Array.from(inMemorySchedulesMap.entries())) {
		if (targetOrgId === undefined || matchesExactOrganizationId(item.organizationId, targetOrgId)) {
			inMemorySchedulesMap.delete(key);
			removeFromLocalStorageSafe(`${LOCAL_STORAGE_SCHEDULES_PREFIX}${key}`);
			deletedKeys.add(key);
		}
	}

	let idbClearedCount = 0;
	try {
		idbClearedCount = await withIdbTransactionRetry(async (db) => {
			if (!db.objectStoreNames.contains(SCHEDULES_CACHE_STORE_NAME)) return 0;
			return new Promise<number>((resolve, reject) => {
				const tx = db.transaction(SCHEDULES_CACHE_STORE_NAME, "readwrite");
				const store = tx.objectStore(SCHEDULES_CACHE_STORE_NAME);
				let removed = 0;

				if (targetOrgId === undefined) {
					const countReq = store.count();
					countReq.onsuccess = () => {
						removed = typeof countReq.result === "number" ? countReq.result : 0;
						const clearReq = store.clear();
						clearReq.onerror = () => reject(clearReq.error ?? new Error("Failed to clear schedules store in IDB"));
					};
					countReq.onerror = () => reject(countReq.error ?? new Error("Failed to count schedules store in IDB"));
				} else {
					const cursorReq = store.openCursor();
					cursorReq.onsuccess = () => {
						const cursor = cursorReq.result;
						if (!cursor) return;
						const row: unknown = cursor.value;
						const rowOrgId =
							isRecord(row) && typeof row.organizationId === "string"
								? row.organizationId
								: undefined;
						if (matchesExactOrganizationId(rowOrgId, targetOrgId)) {
							const keyStr = typeof cursor.key === "string" ? cursor.key : null;
							if (keyStr) {
								inMemorySchedulesMap.delete(keyStr);
								removeFromLocalStorageSafe(`${LOCAL_STORAGE_SCHEDULES_PREFIX}${keyStr}`);
								deletedKeys.add(keyStr);
							}
							cursor.delete();
							removed += 1;
						}
						cursor.continue();
					};
					cursorReq.onerror = () => reject(cursorReq.error ?? new Error("Failed to scan schedules store in IDB"));
				}

				tx.oncomplete = () => resolve(removed);
				tx.onerror = () => reject(tx.error ?? new Error("Failed to clear schedules store in IDB"));
			});
		});
	} catch (err: unknown) {
		logger.warn("[OfflineStorage] Failed to clear schedules store in IDB:", err);
	}
	return targetOrgId === undefined ? Math.max(deletedKeys.size, idbClearedCount) : deletedKeys.size;
}

// ─────────────────────────────────────────────────────────────────────────────
// 11. Patient Cards & Form 043/u Offline IndexedDB Cache (+ OPFS/FTS >= 2000)
// ─────────────────────────────────────────────────────────────────────────────

export async function cachePatientCard(
	card: CachedPatientCard | {
		patientId: string;
		organizationId?: string | undefined;
		personalInfo: CachedPatientCard["personalInfo"];
		card043?: CachedPatientCard["card043"];
		odontogram?: Record<string, unknown> | undefined;
	},
): Promise<CachedPatientCard> {
	const nowMs = Date.now();
	const record: CachedPatientCard = {
		patientId: card.patientId,
		organizationId: card.organizationId,
		personalInfo: card.personalInfo,
		card043: card.card043,
		odontogram: card.odontogram,
		cachedAt: new Date(nowMs).toISOString(),
		cachedAtMs: nowMs,
	};

	setBoundedInMemoryMap(inMemoryPatientsMap, card.patientId, record);

	queueBatchedStorePut({
		storeName: PATIENTS_CACHE_STORE_NAME,
		key: card.patientId,
		record,
		localStorageKey: `${LOCAL_STORAGE_PATIENTS_PREFIX}${card.patientId}`,
		serializedValue: JSON.stringify(record),
	});

	const orgScope = resolveActiveOfflineOrgScope(card.organizationId);
	const wasActive = sqlitePatientsActiveOrgs.has(orgScope);
	const knownCount = trackPatientId(orgScope, card.patientId);

	if (wasActive) {
		const engine = await getInitializedPatientsEngine(orgScope);
		await engine.upsertPatients([record]);
	} else if (knownCount >= SQLITE_SEARCH_ROUTING_THRESHOLD) {
		sqlitePatientsActiveOrgs.add(orgScope);
		const existingCards = await listCachedPatientCards(card.organizationId);
		const byId = new Map<string, CachedPatientCard>();
		for (const item of existingCards) {
			byId.set(item.patientId, item);
		}
		byId.set(record.patientId, record);
		const engine = await getInitializedPatientsEngine(orgScope);
		await engine.upsertPatients(Array.from(byId.values()));
	}

	return record;
}

export async function cachePatientCardsBatch(
	cards: readonly PatientIndexInput[],
	organizationId?: string | undefined,
): Promise<number> {
	if (cards.length === 0) return 0;
	const orgScope = resolveActiveOfflineOrgScope(organizationId);
	const existingKnownCount = knownPatientIdsByOrg.get(orgScope)?.size ?? 0;
	const shouldUseSqlite =
		sqlitePatientsActiveOrgs.has(orgScope) ||
		cards.length >= SQLITE_SEARCH_ROUTING_THRESHOLD ||
		existingKnownCount + cards.length >= SQLITE_SEARCH_ROUTING_THRESHOLD;

	const nowMs = Date.now();
	const nowIso = new Date(nowMs).toISOString();

	if (!shouldUseSqlite) {
		for (const card of cards) {
			if ("personalInfo" in card) {
				await cachePatientCard({
					patientId: card.patientId,
					organizationId: card.organizationId ?? organizationId,
					personalInfo: card.personalInfo,
					card043: card.card043,
					odontogram: card.odontogram,
				});
			} else {
				await cachePatientCard({
					patientId: card.patientId,
					organizationId: card.organizationId ?? organizationId,
					personalInfo: {
						fullName: card.fullName,
						phone: card.phone,
						birthDate: card.birthDate,
					},
					card043: card.card043,
					odontogram: card.odontogram,
				});
			}
		}
		return cards.length;
	}

	const wasActive = sqlitePatientsActiveOrgs.has(orgScope);
	sqlitePatientsActiveOrgs.add(orgScope);
	const engine = await getInitializedPatientsEngine(orgScope);

	if (!wasActive && existingKnownCount > 0) {
		const priorCards = await listCachedPatientCards(organizationId);
		if (priorCards.length > 0) {
			await engine.upsertPatients(priorCards);
		}
	}

	const normalizedBatch: PatientIndexInput[] = cards.map((card) => {
		if ("personalInfo" in card) {
			return {
				...card,
				organizationId: card.organizationId ?? organizationId,
				cachedAt: card.cachedAt ?? nowIso,
				cachedAtMs: card.cachedAtMs ?? nowMs,
			};
		}
		return {
			...card,
			organizationId: card.organizationId ?? organizationId,
			cachedAt: card.cachedAt ?? nowIso,
			cachedAtMs: card.cachedAtMs ?? nowMs,
		};
	});

	const res = await engine.upsertPatients(normalizedBatch);

	// Keep L1 RAM hot with the tail without saturating localStorage on 50k+ sync
	const tailStart = Math.max(0, normalizedBatch.length - 50);
	for (let i = tailStart; i < normalizedBatch.length; i++) {
		const item = normalizedBatch[i];
		if (!item) continue;
		const asCard: CachedPatientCard =
			"personalInfo" in item
				? {
						patientId: item.patientId,
						organizationId: item.organizationId,
						personalInfo: item.personalInfo,
						card043: item.card043,
						odontogram: item.odontogram,
						cachedAt: item.cachedAt ?? nowIso,
						cachedAtMs: item.cachedAtMs ?? nowMs,
					}
				: {
						patientId: item.patientId,
						organizationId: item.organizationId,
						personalInfo: {
							fullName: item.fullName,
							phone: item.phone,
							birthDate: item.birthDate,
						},
						card043: item.card043,
						odontogram: item.odontogram,
						cachedAt: item.cachedAt ?? nowIso,
						cachedAtMs: item.cachedAtMs ?? nowMs,
					};
		setBoundedInMemoryMap(inMemoryPatientsMap, asCard.patientId, asCard);
	}

	return res.upsertedCount;
}

export async function searchCachedPatientCards(
	query: string,
	organizationId?: string | undefined,
	limit = 50,
): Promise<CachedPatientCard[]> {
	const orgScope = resolveActiveOfflineOrgScope(organizationId);
	if (shouldUseSqliteForPatients(orgScope)) {
		const engine = await getInitializedPatientsEngine(orgScope);
		return engine.searchPatients(query, limit);
	}

	const cards = await listCachedPatientCards(organizationId);
	const qNorm = normalizeClinicalSearchText(query || "");
	if (!qNorm) {
		return cards.slice(0, Math.max(1, limit));
	}

	const tokens = qNorm.split(/\s+/).filter(Boolean);
	const matched: CachedPatientCard[] = [];
	for (const card of cards) {
		const fullNameNorm = normalizeClinicalSearchText(card.personalInfo.fullName || "");
		const phoneDigits = extractClinicalPhoneDigits(card.personalInfo.phone || "");
		const allHit = tokens.every((token) => {
			if (fullNameNorm.includes(token)) return true;
			const tokenDigits = extractClinicalPhoneDigits(token);
			if (tokenDigits.length > 0 && phoneDigits) {
				const effective =
					tokenDigits.length >= 4 && (tokenDigits.startsWith("7") || tokenDigits.startsWith("8"))
						? tokenDigits.slice(1)
						: tokenDigits;
				return phoneDigits.includes(tokenDigits) || (effective.length > 0 && phoneDigits.includes(effective));
			}
			return false;
		});
		if (allHit) {
			matched.push(card);
			if (matched.length >= limit) break;
		}
	}
	return matched;
}

export async function getCachedPatientCard(
	patientId: string,
	organizationId?: string | undefined,
): Promise<CachedPatientCard | null> {
	// 1. Fast L1 In-Memory RAM hit (0 ms, zero 5400 RPM HDD seek)
	const mem = inMemoryPatientsMap.get(patientId);
	if (mem && matchesExactOrganizationId(mem.organizationId, organizationId)) {
		return mem;
	}

	let idbResult: CachedPatientCard | null = null;
	try {
		idbResult = await withIdbTransactionRetry(async (db) => {
			if (!db.objectStoreNames.contains(PATIENTS_CACHE_STORE_NAME)) return null;
			return new Promise<CachedPatientCard | null>((resolve, reject) => {
				const tx = db.transaction(PATIENTS_CACHE_STORE_NAME, "readonly");
				const store = tx.objectStore(PATIENTS_CACHE_STORE_NAME);
				const req = store.get(patientId);
				req.onsuccess = () => {
					const raw: unknown = req.result;
					resolve(isCachedPatientCard(raw) ? raw : null);
				};
				req.onerror = () => reject(req.error);
			});
		});
	} catch (err: unknown) {
		logger.warn(`[OfflineStorage] Failed to read cached patient card from IDB for ${patientId}:`, err);
	}

	if (idbResult && matchesExactOrganizationId(idbResult.organizationId, organizationId)) {
		setBoundedInMemoryMap(inMemoryPatientsMap, patientId, idbResult);
		return idbResult;
	}

	const rawLocal = getFromLocalStorageSafe(`${LOCAL_STORAGE_PATIENTS_PREFIX}${patientId}`);
	if (rawLocal) {
		try {
			const parsed: unknown = await parseJsonNonBlocking<CachedPatientCard>(rawLocal);
			if (
				isCachedPatientCard(parsed) &&
				matchesExactOrganizationId(parsed.organizationId, organizationId)
			) {
				setBoundedInMemoryMap(inMemoryPatientsMap, patientId, parsed);
				return parsed;
			}
		} catch (err: unknown) {
			logger.warn(`[OfflineStorage] Failed to parse cached patient card from local storage for ${patientId}:`, err);
		}
	}

	return null;
}

export async function listCachedPatientCards(
	organizationId?: string | undefined,
): Promise<CachedPatientCard[]> {
	let list: CachedPatientCard[] = [];
	try {
		list = await withIdbTransactionRetry(async (db) => {
			if (!db.objectStoreNames.contains(PATIENTS_CACHE_STORE_NAME)) return [];
			return new Promise<CachedPatientCard[]>((resolve, reject) => {
				const tx = db.transaction(PATIENTS_CACHE_STORE_NAME, "readonly");
				const store = tx.objectStore(PATIENTS_CACHE_STORE_NAME);
				const req = store.getAll();
				req.onsuccess = () => {
					const raw: unknown = req.result;
					resolve(Array.isArray(raw) ? raw.filter(isCachedPatientCard) : []);
				};
				req.onerror = () => reject(req.error);
			});
		});
	} catch (err: unknown) {
		logger.warn("[OfflineStorage] Failed to list cached patient cards from IDB, falling back to memory:", err);
		list = Array.from(inMemoryPatientsMap.values());
	}

	if (list.length === 0) {
		list = Array.from(inMemoryPatientsMap.values());
	}

	return list.filter((item) => matchesExactOrganizationId(item.organizationId, organizationId));
}

export async function deleteCachedPatientCard(
	patientId: string,
	organizationId?: string | undefined,
): Promise<void> {
	inMemoryPatientsMap.delete(patientId);
	removeFromLocalStorageSafe(`${LOCAL_STORAGE_PATIENTS_PREFIX}${patientId}`);
	if (organizationId !== undefined) {
		const orgScope = resolveActiveOfflineOrgScope(organizationId);
		knownPatientIdsByOrg.get(orgScope)?.delete(patientId);
	} else {
		for (const idSet of knownPatientIdsByOrg.values()) {
			idSet.delete(patientId);
		}
	}
	try {
		await withIdbTransactionRetry(async (db) => {
			if (!db.objectStoreNames.contains(PATIENTS_CACHE_STORE_NAME)) return;
			return new Promise<void>((resolve, reject) => {
				const tx = db.transaction(PATIENTS_CACHE_STORE_NAME, "readwrite");
				const store = tx.objectStore(PATIENTS_CACHE_STORE_NAME);
				const req = store.delete(patientId);
				req.onsuccess = () => resolve();
				req.onerror = () => reject(req.error);
			});
		});
	} catch (err: unknown) {
		logger.warn(`[OfflineStorage] Failed to delete patient card from IDB for ${patientId}:`, err);
	}

	if (sqliteModulePromise !== null) {
		try {
			const mod = await loadSqliteSearchEngineModule();
			const tombstones: SqliteTombstoneInput[] = [{ entityKind: "patient", entityId: patientId }];
			if (organizationId !== undefined) {
				const orgScope = resolveActiveOfflineOrgScope(organizationId);
				const engine = mod.getSqliteSearchEngine(orgScope);
				await engine.deleteTombstones(tombstones);
			} else {
				for (const engine of mod.getActiveSqliteSearchEngines()) {
					await engine.deleteTombstones(tombstones);
				}
			}
		} catch (sqliteErr: unknown) {
			logger.warn(`[OfflineStorage] Failed to delete patient ${patientId} from SQLite index:`, sqliteErr);
		}
	}
}

export async function applyOfflineSyncTombstones(
	tombstones: readonly SqliteTombstoneInput[],
	organizationId?: string | undefined,
): Promise<number> {
	if (tombstones.length === 0) return 0;

	const patientEntityIds: string[] = [];
	const serviceEntityIds: string[] = [];
	const clinicalCacheKeys: string[] = [];

	for (const tomb of tombstones) {
		const kind = tomb.entityKind.trim().toLowerCase();
		const targetId = tomb.entityId.trim();
		if (!targetId) continue;

		if (kind === "patient" || kind === "patient_administrative_profile" || kind === "patient_card") {
			patientEntityIds.push(targetId);
			inMemoryPatientsMap.delete(targetId);
			removeFromLocalStorageSafe(`${LOCAL_STORAGE_PATIENTS_PREFIX}${targetId}`);
			if (organizationId !== undefined) {
				knownPatientIdsByOrg.get(resolveActiveOfflineOrgScope(organizationId))?.delete(targetId);
			} else {
				for (const idSet of knownPatientIdsByOrg.values()) {
					idSet.delete(targetId);
				}
			}
		} else if (
			kind === "service_catalog_item" ||
			kind === "service_item" ||
			kind === "pricelist" ||
			kind === "pricelist_804n"
		) {
			serviceEntityIds.push(targetId);
		}

		const cacheKey = `${kind}_${targetId}`;
		clinicalCacheKeys.push(cacheKey);
		inMemoryClinicalCacheMap.delete(cacheKey);
		removeLocalStorageClinicalCache(cacheKey);
	}

	if (patientEntityIds.length > 0 || clinicalCacheKeys.length > 0) {
		try {
			await withIdbTransactionRetry(async (db) => {
				const storesToWrite: string[] = [];
				if (patientEntityIds.length > 0 && db.objectStoreNames.contains(PATIENTS_CACHE_STORE_NAME)) {
					storesToWrite.push(PATIENTS_CACHE_STORE_NAME);
				}
				if (clinicalCacheKeys.length > 0 && db.objectStoreNames.contains(CLINICAL_CACHE_STORE_NAME)) {
					storesToWrite.push(CLINICAL_CACHE_STORE_NAME);
				}
				if (storesToWrite.length === 0) return;
				return new Promise<void>((resolve, reject) => {
					const tx = db.transaction(storesToWrite, "readwrite");
					if (storesToWrite.includes(PATIENTS_CACHE_STORE_NAME)) {
						const pStore = tx.objectStore(PATIENTS_CACHE_STORE_NAME);
						for (const pid of patientEntityIds) {
							pStore.delete(pid);
						}
					}
					if (storesToWrite.includes(CLINICAL_CACHE_STORE_NAME)) {
						const cStore = tx.objectStore(CLINICAL_CACHE_STORE_NAME);
						for (const ck of clinicalCacheKeys) {
							cStore.delete(ck);
						}
					}
					tx.oncomplete = () => resolve();
					tx.onerror = () => reject(tx.error ?? new Error("Failed to batch delete tombstones in IDB"));
				});
			});
		} catch (err: unknown) {
			logger.warn("[OfflineStorage] Batch tombstone IDB cleanup skipped:", err);
		}
	}

	if (serviceEntityIds.length > 0) {
		await deleteCachedPriceListItems(serviceEntityIds, organizationId);
	}

	if (sqliteModulePromise !== null) {
		const mod = await loadSqliteSearchEngineModule();
		if (organizationId !== undefined) {
			const orgScope = resolveActiveOfflineOrgScope(organizationId);
			const engine = mod.getSqliteSearchEngine(orgScope);
			await engine.deleteTombstones(tombstones);
		} else {
			for (const engine of mod.getActiveSqliteSearchEngines()) {
				await engine.deleteTombstones(tombstones);
			}
		}
	}

	return clinicalCacheKeys.length;
}

/**
 * Purges stale patient cards and clinical cache records not present in a completed full snapshot.
 * Preserves non-PII catalogs (`pricelist*`, `service_catalog*`, `icd10*`) and never touches outbox `mutations`.
 */
export async function clearStaleClinicalCacheEntries(params: {
	readonly keepPatientIds: ReadonlySet<string>;
	readonly keepClinicalCacheKeys: ReadonlySet<string>;
	readonly organizationId?: string | undefined;
}): Promise<{ readonly removedPatients: number; readonly removedClinicalKeys: number }> {
	const { keepPatientIds, keepClinicalCacheKeys, organizationId } = params;
	const stalePatientIds: string[] = [];
	const staleClinicalKeys: string[] = [];

	for (const [pid, card] of inMemoryPatientsMap.entries()) {
		if (organizationId && !matchesExactOrganizationId(card.organizationId, organizationId)) {
			continue;
		}
		if (!keepPatientIds.has(pid)) {
			stalePatientIds.push(pid);
			inMemoryPatientsMap.delete(pid);
			removeFromLocalStorageSafe(`${LOCAL_STORAGE_PATIENTS_PREFIX}${pid}`);
		}
	}
	if (organizationId) {
		const orgScope = resolveActiveOfflineOrgScope(organizationId);
		const knownSet = knownPatientIdsByOrg.get(orgScope);
		if (knownSet) {
			for (const pid of stalePatientIds) knownSet.delete(pid);
		}
	} else {
		for (const knownSet of knownPatientIdsByOrg.values()) {
			for (const pid of stalePatientIds) knownSet.delete(pid);
		}
	}

	for (const [cacheKey, entry] of inMemoryClinicalCacheMap.entries()) {
		if (isNonPiiClinicalCacheKey(cacheKey)) continue;
		if (organizationId && !matchesExactOrganizationId(entry.organizationId, organizationId)) {
			continue;
		}
		if (!keepClinicalCacheKeys.has(cacheKey)) {
			staleClinicalKeys.push(cacheKey);
			inMemoryClinicalCacheMap.delete(cacheKey);
			removeLocalStorageClinicalCache(cacheKey);
		}
	}

	let removedPatients = stalePatientIds.length;
	let removedClinicalKeys = staleClinicalKeys.length;

	if (isIndexedDbAvailable()) {
		try {
			const idbResult = await withIdbTransactionRetry(async (db) => {
				const storesToWrite: string[] = [];
				if (db.objectStoreNames.contains(PATIENTS_CACHE_STORE_NAME)) {
					storesToWrite.push(PATIENTS_CACHE_STORE_NAME);
				}
				if (db.objectStoreNames.contains(CLINICAL_CACHE_STORE_NAME)) {
					storesToWrite.push(CLINICAL_CACHE_STORE_NAME);
				}
				if (storesToWrite.length === 0) return { p: 0, c: 0 };
				return new Promise<{ p: number; c: number }>((resolve, reject) => {
					const tx = db.transaction(storesToWrite, "readwrite");
					let pCount = 0;
					let cCount = 0;
					if (storesToWrite.includes(PATIENTS_CACHE_STORE_NAME)) {
						const pStore = tx.objectStore(PATIENTS_CACHE_STORE_NAME);
						const req = pStore.getAll();
						req.onsuccess = () => {
							const rows = Array.isArray(req.result) ? req.result : [];
							for (const row of rows) {
								if (!row || typeof row !== "object") continue;
								const pid = typeof row.patientId === "string" ? row.patientId : null;
								if (!pid || keepPatientIds.has(pid)) continue;
								if (organizationId && !matchesExactOrganizationId(row.organizationId, organizationId)) continue;
								pStore.delete(pid);
								pCount += 1;
							}
						};
					}
					if (storesToWrite.includes(CLINICAL_CACHE_STORE_NAME)) {
						const cStore = tx.objectStore(CLINICAL_CACHE_STORE_NAME);
						const req = cStore.getAll();
						req.onsuccess = () => {
							const rows = Array.isArray(req.result) ? req.result : [];
							for (const row of rows) {
								if (!row || typeof row !== "object") continue;
								const key = typeof row.cacheKey === "string" ? row.cacheKey : null;
								if (!key || isNonPiiClinicalCacheKey(key) || keepClinicalCacheKeys.has(key)) continue;
								if (organizationId && !matchesExactOrganizationId(row.organizationId, organizationId)) continue;
								cStore.delete(key);
								cCount += 1;
							}
						};
					}
					tx.oncomplete = () => resolve({ p: pCount, c: cCount });
					tx.onerror = () => reject(tx.error ?? new Error("Failed to purge stale snapshot entries from IDB"));
				});
			});
			removedPatients = Math.max(removedPatients, idbResult.p);
			removedClinicalKeys = Math.max(removedClinicalKeys, idbResult.c);
		} catch (err: unknown) {
			logger.warn("[OfflineStorage] Failed to clear stale snapshot entries in IDB:", err);
		}
	}

	return { removedPatients, removedClinicalKeys };
}
