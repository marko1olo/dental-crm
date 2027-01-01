import { syncMutationEntityKindSchema } from "@dental/shared/sync/types";
import { logger } from "../../../utils/logger";
import { isPlainRecord } from "../../../utils/typeGuards";
import {
	CLINICAL_CACHE_STORE_NAME,
	DRAFTS_STORE_NAME,
	ICD10_CACHE_STORE_NAME,
	LOCAL_STORAGE_DRAFTS_PREFIX,
	MUTATIONS_STORE_NAME,
	ODONTOGRAM_CACHE_STORE_NAME,
	PATIENTS_CACHE_STORE_NAME,
	PRICELIST_CACHE_STORE_NAME,
	SCHEDULES_CACHE_STORE_NAME,
} from "./constants";
import { yieldToMainThread } from "./idbBatchBuffer";
import { removeLocalStorageClinicalCache } from "./idbClinicalCache";
import {
	isIndexedDbAvailable,
	openOfflineOutboxDb,
	withIdbTransactionRetry,
} from "./idbDatabase";
import { getLocalStorageMutations } from "./idbLocalStorageFallback";
import {
	inMemoryClinicalCacheMap,
	inMemoryDraftsMap,
	inMemoryIcd10Map,
	inMemoryOdontogramsMap,
	inMemoryPatientsMap,
	inMemoryPriceListsMap,
	inMemorySchedulesMap,
	setBoundedInMemoryMap,
} from "./idbMemory";
import { clearSyncedOfflineMutations } from "./idbSyncQueue";
import { resolveActiveOfflineOrgScope } from "./constants";
import { ensureOfflineStorageQuotaProtectionOnce } from "../storageQuotaGuard";
import type {
	CachedActiveSchedule,
	CachedIcd10Dictionary,
	CachedOdontogram,
	CachedOdontogramTooth,
	CachedPatientCard,
	CachedPriceList804n,
	Icd10DictionaryItem,
	MutationEntityType,
	OfflineDraft,
	OfflineQueueMetrics,
	PriceList804nItem,
	StorageEstimateInfo,
} from "./types";

const LOCAL_MUTATION_ENTITY_TYPES = new Set<MutationEntityType>([
	"RECORD_DIARY_DRAFT",
	"DIARY_043_DRAFT",
	"ODONTOGRAM_STATUS",
	"PRESCRIPTION_107_DRAFT",
	"DOCUMENT_DRAFT",
	"CASH_RECEIPT_DRAFT",
	"APPOINTMENT_BOOKING_DRAFT",
	"TREATMENT_PLAN_DRAFT",
	"PATIENT_DRAFT",
	"IMAGING_STUDY_DRAFT",
	"GENERIC",
	"odontogram",
	"treatment_plan",
	"visit",
	"patient",
	"patient_card_043",
	"payment",
	"appointment",
	"pricelist",
	"pricelist_804n",
	"service_item",
	"inventory",
	"prescription",
	"icd10",
	"icd10_dictionary",
]);

function isMutationEntityTypeValue(value: unknown): value is MutationEntityType {
	if (typeof value !== "string") return false;
	for (const allowed of LOCAL_MUTATION_ENTITY_TYPES) {
		if (value === allowed) return true;
	}
	return syncMutationEntityKindSchema.safeParse(value).success;
}

function toOfflineDraftOrNull(raw: unknown): OfflineDraft<unknown> | null {
	if (!isPlainRecord(raw)) return null;
	if (
		typeof raw.draftKey !== "string" ||
		!raw.draftKey ||
		!isMutationEntityTypeValue(raw.entityType) ||
		typeof raw.entityId !== "string" ||
		typeof raw.updatedAt !== "string" ||
		typeof raw.updatedAtMs !== "number" ||
		typeof raw.version !== "number" ||
		!("data" in raw)
	) {
		return null;
	}
	return {
		draftKey: raw.draftKey,
		entityType: raw.entityType,
		entityId: raw.entityId,
		data: raw.data,
		updatedAt: raw.updatedAt,
		updatedAtMs: raw.updatedAtMs,
		version: raw.version,
		...(typeof raw.organizationId === "string" ? { organizationId: raw.organizationId } : {}),
	};
}

function toCachedScheduleOrNull(raw: unknown): CachedActiveSchedule | null {
	if (!isPlainRecord(raw)) return null;
	if (
		typeof raw.scheduleKey !== "string" ||
		!raw.scheduleKey ||
		typeof raw.date !== "string" ||
		!Array.isArray(raw.appointments) ||
		typeof raw.cachedAt !== "string" ||
		typeof raw.cachedAtMs !== "number"
	) {
		return null;
	}
	return {
		scheduleKey: raw.scheduleKey,
		date: raw.date,
		appointments: raw.appointments.filter(isPlainRecord),
		cachedAt: raw.cachedAt,
		cachedAtMs: raw.cachedAtMs,
		...(typeof raw.organizationId === "string" ? { organizationId: raw.organizationId } : {}),
	};
}

function toPriceListItemOrNull(raw: unknown): PriceList804nItem | null {
	if (!isPlainRecord(raw)) return null;
	if (
		typeof raw.code804n !== "string" ||
		typeof raw.name !== "string" ||
		typeof raw.priceRub !== "number" ||
		typeof raw.priceKopecks !== "number"
	) {
		return null;
	}
	return {
		code804n: raw.code804n,
		name: raw.name,
		priceRub: raw.priceRub,
		priceKopecks: raw.priceKopecks,
		...(typeof raw.category === "string" ? { category: raw.category } : {}),
		...(typeof raw.unit === "string" ? { unit: raw.unit } : {}),
		...(typeof raw.isActive === "boolean" ? { isActive: raw.isActive } : {}),
	};
}

function toCachedPriceListOrNull(raw: unknown): CachedPriceList804n | null {
	if (!isPlainRecord(raw)) return null;
	if (
		typeof raw.catalogKey !== "string" ||
		!raw.catalogKey ||
		!Array.isArray(raw.items) ||
		typeof raw.cachedAt !== "string" ||
		typeof raw.cachedAtMs !== "number"
	) {
		return null;
	}
	const items: PriceList804nItem[] = [];
	for (const entry of raw.items) {
		const item = toPriceListItemOrNull(entry);
		if (item) items.push(item);
	}
	return {
		catalogKey: raw.catalogKey,
		items,
		cachedAt: raw.cachedAt,
		cachedAtMs: raw.cachedAtMs,
		...(typeof raw.organizationId === "string" ? { organizationId: raw.organizationId } : {}),
		...(typeof raw.version === "string" ? { version: raw.version } : {}),
	};
}

function toIcd10ItemOrNull(raw: unknown): Icd10DictionaryItem | null {
	if (!isPlainRecord(raw) || typeof raw.code !== "string" || typeof raw.name !== "string") {
		return null;
	}
	return {
		code: raw.code,
		name: raw.name,
		...(typeof raw.category === "string" ? { category: raw.category } : {}),
		...(typeof raw.class === "string" ? { class: raw.class } : {}),
	};
}

function toCachedIcd10OrNull(raw: unknown): CachedIcd10Dictionary | null {
	if (!isPlainRecord(raw)) return null;
	if (
		typeof raw.dictionaryKey !== "string" ||
		!raw.dictionaryKey ||
		!Array.isArray(raw.items) ||
		typeof raw.cachedAt !== "string" ||
		typeof raw.cachedAtMs !== "number"
	) {
		return null;
	}
	const items: Icd10DictionaryItem[] = [];
	for (const entry of raw.items) {
		const item = toIcd10ItemOrNull(entry);
		if (item) items.push(item);
	}
	return {
		dictionaryKey: raw.dictionaryKey,
		items,
		cachedAt: raw.cachedAt,
		cachedAtMs: raw.cachedAtMs,
	};
}

function toCachedPatientCardOrNull(raw: unknown): CachedPatientCard | null {
	if (!isPlainRecord(raw)) return null;
	if (
		typeof raw.patientId !== "string" ||
		!raw.patientId ||
		!isPlainRecord(raw.personalInfo) ||
		typeof raw.personalInfo.fullName !== "string" ||
		typeof raw.cachedAt !== "string" ||
		typeof raw.cachedAtMs !== "number"
	) {
		return null;
	}
	const info = raw.personalInfo;
	const fullName = info.fullName;
	if (typeof fullName !== "string") {
		return null;
	}
	const personalInfo: CachedPatientCard["personalInfo"] = {
		fullName,
		...(typeof info.birthDate === "string" ? { birthDate: info.birthDate } : {}),
		...(typeof info.phone === "string" ? { phone: info.phone } : {}),
		...(typeof info.passport === "string" ? { passport: info.passport } : {}),
		...(typeof info.snils === "string" ? { snils: info.snils } : {}),
		...(typeof info.policyOms === "string" ? { policyOms: info.policyOms } : {}),
		...(typeof info.gender === "string" ? { gender: info.gender } : {}),
		...(typeof info.email === "string" ? { email: info.email } : {}),
	};
	let card043: CachedPatientCard["card043"];
	if (isPlainRecord(raw.card043)) {
		const c = raw.card043;
		const allergies = Array.isArray(c.allergies)
			? c.allergies.filter((item): item is string => typeof item === "string")
			: undefined;
		const visits = Array.isArray(c.visits) ? c.visits.filter(isPlainRecord) : undefined;
		card043 = {
			...(typeof c.anamnesis === "string" ? { anamnesis: c.anamnesis } : {}),
			...(typeof c.complaints === "string" ? { complaints: c.complaints } : {}),
			...(typeof c.pastDiseases === "string" ? { pastDiseases: c.pastDiseases } : {}),
			...(allergies !== undefined ? { allergies } : {}),
			...(typeof c.diagnosisIcd10 === "string" ? { diagnosisIcd10: c.diagnosisIcd10 } : {}),
			...(typeof c.treatmentPlan === "string" ? { treatmentPlan: c.treatmentPlan } : {}),
			...(visits !== undefined ? { visits } : {}),
		};
	}
	return {
		patientId: raw.patientId,
		personalInfo,
		cachedAt: raw.cachedAt,
		cachedAtMs: raw.cachedAtMs,
		...(typeof raw.organizationId === "string" ? { organizationId: raw.organizationId } : {}),
		...(card043 !== undefined ? { card043 } : {}),
		...(isPlainRecord(raw.odontogram) ? { odontogram: raw.odontogram } : {}),
	};
}

function toCachedOdontogramToothOrNull(raw: unknown): CachedOdontogramTooth | null {
	if (!isPlainRecord(raw)) return null;
	if (typeof raw.toothNumber !== "number" || typeof raw.statusCode !== "string") {
		return null;
	}
	const surfaces = Array.isArray(raw.surfaces)
		? raw.surfaces.filter((item): item is string => typeof item === "string")
		: undefined;
	return {
		toothNumber: raw.toothNumber,
		statusCode: raw.statusCode,
		...(surfaces !== undefined ? { surfaces } : {}),
		...(typeof raw.mobility === "number" ? { mobility: raw.mobility } : {}),
		...(typeof raw.notes === "string" ? { notes: raw.notes } : {}),
		...(typeof raw.updatedAt === "string" ? { updatedAt: raw.updatedAt } : {}),
	};
}

function toCachedOdontogramOrNull(raw: unknown): CachedOdontogram | null {
	if (!isPlainRecord(raw)) return null;
	if (
		typeof raw.patientId !== "string" ||
		!raw.patientId ||
		!Array.isArray(raw.teeth) ||
		typeof raw.cachedAt !== "string" ||
		typeof raw.cachedAtMs !== "number"
	) {
		return null;
	}
	const teeth: CachedOdontogramTooth[] = [];
	for (const entry of raw.teeth) {
		const tooth = toCachedOdontogramToothOrNull(entry);
		if (tooth) teeth.push(tooth);
	}
	return {
		patientId: raw.patientId,
		teeth,
		cachedAt: raw.cachedAt,
		cachedAtMs: raw.cachedAtMs,
		...(typeof raw.organizationId === "string" ? { organizationId: raw.organizationId } : {}),
		...(typeof raw.adultMode === "boolean" ? { adultMode: raw.adultMode } : {}),
	};
}

/**
 * Получение метрик очереди мутаций и черновиков
 */
export async function getOfflineQueueMetrics(): Promise<OfflineQueueMetrics> {
	let pendingCount = 0;
	let syncingCount = 0;
	let failedCount = 0;
	let syncedCount = 0;
	let quarantinedCount = 0;
	let totalDrafts = 0;

	try {
		await withIdbTransactionRetry(async (db) => {
			return new Promise<void>((resolve, reject) => {
				const tx = db.transaction(
					[MUTATIONS_STORE_NAME, DRAFTS_STORE_NAME],
					"readonly",
				);
				const mutStore = tx.objectStore(MUTATIONS_STORE_NAME);
				const draftStore = tx.objectStore(DRAFTS_STORE_NAME);

				const mutReq = mutStore.getAll();
				const draftCountReq = draftStore.count();

				mutReq.onsuccess = () => {
					const mutations: unknown[] = Array.isArray(mutReq.result) ? mutReq.result : [];
					for (const m of mutations) {
						if (!isPlainRecord(m)) continue;
						if (m.status === "pending") pendingCount++;
						else if (m.status === "syncing") syncingCount++;
						else if (m.status === "failed") failedCount++;
						else if (m.status === "synced") syncedCount++;
						else if (m.status === "quarantined") quarantinedCount++;
					}
				};

				draftCountReq.onsuccess = () => {
					totalDrafts = draftCountReq.result || 0;
				};

				tx.oncomplete = () => resolve();
				tx.onerror = () => reject(tx.error ?? new Error("Failed to get metrics"));
			});
		});
	} catch (err) {
		logger.warn("[OfflineStorage] Failed to read queue metrics from IDB, falling back to localStorage", err);
		const list = getLocalStorageMutations();
		for (const m of list) {
			if (m.status === "pending") pendingCount++;
			else if (m.status === "syncing") syncingCount++;
			else if (m.status === "failed") failedCount++;
			else if (m.status === "synced") syncedCount++;
			else if (m.status === "quarantined") quarantinedCount++;
		}
		if (typeof window !== "undefined" && window.localStorage) {
			for (let i = 0; i < window.localStorage.length; i++) {
				const key = window.localStorage.key(i);
				if (key?.startsWith(LOCAL_STORAGE_DRAFTS_PREFIX)) {
					totalDrafts++;
				}
			}
		}
	}

	return {
		pendingCount,
		syncingCount,
		failedCount,
		syncedCount,
		quarantinedCount,
		totalDrafts,
	};
}

/**
 * Преобразование байтов в понятный человеку формат («45 ГБ», «120 МБ»)
 */
export function formatBytesHuman(bytes: number): string {
	if (bytes <= 0) return "0 Б";
	const units = ["Б", "КБ", "МБ", "ГБ", "ТБ"];
	const i = Math.floor(Math.log(bytes) / Math.log(1024));
	const safeIndex = Math.min(i, units.length - 1);
	const size = bytes / Math.pow(1024, safeIndex);
	return `${size >= 10 || safeIndex === 0 ? Math.round(size) : size.toFixed(1)} ${units[safeIndex]}`;
}

/**
 * Опрос текущей квоты и занятого дискового пространства через navigator.storage.estimate()
 */
export async function getStorageEstimate(): Promise<StorageEstimateInfo> {
	if (
		typeof navigator !== "undefined" &&
		navigator.storage &&
		typeof navigator.storage.estimate === "function"
	) {
		try {
			const est = await navigator.storage.estimate();
			const hasQuota = typeof est.quota === "number" && Number.isFinite(est.quota) && est.quota > 0;
			const hasUsage = typeof est.usage === "number" && Number.isFinite(est.usage) && est.usage >= 0;
			if (!hasQuota) {
				const usage = hasUsage ? est.usage ?? 0 : 0;
				return {
					usageBytes: usage,
					quotaBytes: 0,
					percentUsed: 0,
					freeBytes: 0,
					freeFormatted: "Недоступно",
					usageFormatted: hasUsage ? formatBytesHuman(usage) : "Недоступно",
					isWarning: false,
					isUnknown: true,
				};
			}
			const usage = hasUsage ? est.usage ?? 0 : 0;
			const quota = est.quota ?? 0;
			const percentUsed = Math.min(100, Math.round((usage / quota) * 100));
			const freeBytes = Math.max(0, quota - usage);
			return {
				usageBytes: usage,
				quotaBytes: quota,
				percentUsed,
				freeBytes,
				freeFormatted: formatBytesHuman(freeBytes),
				usageFormatted: formatBytesHuman(usage),
				isWarning: percentUsed > 80,
				isUnknown: false,
			};
		} catch (err) {
			logger.warn("[OfflineStorage] navigator.storage.estimate failed", err);
		}
	}

	return {
		usageBytes: 0,
		quotaBytes: 0,
		percentUsed: 0,
		freeBytes: 0,
		freeFormatted: "Недоступно",
		usageFormatted: "Недоступно",
		isWarning: false,
		isUnknown: true,
	};
}

/**
 * 1-клик очистка синхронизированных черновиков и устаревшего кэша (> 7 дней)
 */
export async function purgeSyncedDraftsAndOldCache(organizationId?: string): Promise<{
	purgedDrafts: number;
	purgedCache: number;
}> {
	let purgedDrafts = 0;
	let purgedCache = 0;

	// 1. Очистка уже синхронизированных мутаций из очереди
	try {
		purgedDrafts = await clearSyncedOfflineMutations(
			organizationId ?? resolveActiveOfflineOrgScope(),
		);
	} catch (err) {
		logger.warn("[OfflineStorage] clearSyncedOfflineMutations failed during purge", err);
	}

	// 2. Очистка устаревшего кэша (старше 7 дней)
	try {
		await withIdbTransactionRetry(async (db) => {
			if (!db.objectStoreNames.contains(CLINICAL_CACHE_STORE_NAME)) {
				return;
			}
			return new Promise<void>((resolve, reject) => {
				const tx = db.transaction(CLINICAL_CACHE_STORE_NAME, "readwrite");
				const cacheStore = tx.objectStore(CLINICAL_CACHE_STORE_NAME);
				const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
				const allCacheReq = cacheStore.getAll();
				allCacheReq.onsuccess = () => {
					const entries: unknown[] = Array.isArray(allCacheReq.result) ? allCacheReq.result : [];
					for (const entry of entries) {
						if (!isPlainRecord(entry)) continue;
						const key =
							typeof entry.cacheKey === "string"
								? entry.cacheKey
								: typeof entry.key === "string"
									? entry.key
									: undefined;
						const cachedTime =
							typeof entry.cachedAtMs === "number"
								? entry.cachedAtMs
								: typeof entry.cachedAt === "number"
									? entry.cachedAt
									: undefined;
						if (key && cachedTime && cachedTime < sevenDaysAgo) {
							cacheStore.delete(key);
							removeLocalStorageClinicalCache(key);
							inMemoryClinicalCacheMap.delete(key);
							purgedCache++;
						}
					}
					resolve();
				};
				allCacheReq.onerror = () => reject(allCacheReq.error);
			});
		});
	} catch (err) {
		logger.warn("[OfflineStorage] purgeCache failed during purge", err);
	}

	return { purgedDrafts, purgedCache };
}

/**
 * 0-Seek RAM Pre-warming for slow laptop HDDs (5400 RPM / low-spec PCs).
 * Asynchronously loads pending drafts, active schedules, price lists, and dictionaries
 * into L1 in-memory Maps during browser idle. Once pre-warmed, subsequent queries
 * execute in 0ms without disk I/O or IndexedDB transaction overhead.
 */
let isPrewarmComplete = false;
let prewarmPromise: Promise<void> | null = null;

export function prewarmOfflineCachesToRam(): Promise<void> {
	if (isPrewarmComplete) {
		return Promise.resolve();
	}
	if (prewarmPromise) {
		return prewarmPromise;
	}

	prewarmPromise = (async () => {
		try {
			if (!isIndexedDbAvailable()) return;
			const db = await openOfflineOutboxDb();

			// 1. Pre-warm drafts
			if (db.objectStoreNames.contains(DRAFTS_STORE_NAME)) {
				try {
					const tx = db.transaction(DRAFTS_STORE_NAME, "readonly");
					const store = tx.objectStore(DRAFTS_STORE_NAME);
					const req = store.getAll();
					const drafts = await new Promise<unknown[]>((resolve, reject) => {
						req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
						req.onerror = () => reject(req.error);
					});
					let draftCount = 0;
					for (const rawDraft of drafts) {
						const draft = toOfflineDraftOrNull(rawDraft);
						if (draft && !inMemoryDraftsMap.has(draft.draftKey)) {
							setBoundedInMemoryMap(inMemoryDraftsMap, draft.draftKey, draft);
						}
						if (++draftCount % 40 === 0) await yieldToMainThread();
					}
				} catch (err) {
					logger.warn("[OfflineStorage] Prewarm drafts warning:", err);
				}
			}
			await yieldToMainThread();

			// 2. Pre-warm active schedules
			if (db.objectStoreNames.contains(SCHEDULES_CACHE_STORE_NAME)) {
				try {
					const tx = db.transaction(SCHEDULES_CACHE_STORE_NAME, "readonly");
					const store = tx.objectStore(SCHEDULES_CACHE_STORE_NAME);
					const req = store.getAll();
					const schedules = await new Promise<unknown[]>((resolve, reject) => {
						req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
						req.onerror = () => reject(req.error);
					});
					let schedCount = 0;
					for (const rawSched of schedules) {
						const sched = toCachedScheduleOrNull(rawSched);
						if (sched && !inMemorySchedulesMap.has(sched.scheduleKey)) {
							setBoundedInMemoryMap(inMemorySchedulesMap, sched.scheduleKey, sched);
						}
						if (++schedCount % 40 === 0) await yieldToMainThread();
					}
				} catch (err) {
					logger.warn("[OfflineStorage] Prewarm schedules warning:", err);
				}
			}
			await yieldToMainThread();

			// 3. Pre-warm price lists
			if (db.objectStoreNames.contains(PRICELIST_CACHE_STORE_NAME)) {
				try {
					const tx = db.transaction(PRICELIST_CACHE_STORE_NAME, "readonly");
					const store = tx.objectStore(PRICELIST_CACHE_STORE_NAME);
					const req = store.getAll();
					const priceLists = await new Promise<unknown[]>((resolve, reject) => {
						req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
						req.onerror = () => reject(req.error);
					});
					let plCount = 0;
					for (const rawPl of priceLists) {
						const pl = toCachedPriceListOrNull(rawPl);
						if (pl && !inMemoryPriceListsMap.has(pl.catalogKey)) {
							setBoundedInMemoryMap(inMemoryPriceListsMap, pl.catalogKey, pl);
						}
						if (++plCount % 40 === 0) await yieldToMainThread();
					}
				} catch (err) {
					logger.warn("[OfflineStorage] Prewarm price lists warning:", err);
				}
			}
			await yieldToMainThread();

			// 4. Pre-warm ICD-10 dictionary
			if (db.objectStoreNames.contains(ICD10_CACHE_STORE_NAME)) {
				try {
					const tx = db.transaction(ICD10_CACHE_STORE_NAME, "readonly");
					const store = tx.objectStore(ICD10_CACHE_STORE_NAME);
					const req = store.getAll();
					const icd10List = await new Promise<unknown[]>((resolve, reject) => {
						req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
						req.onerror = () => reject(req.error);
					});
					let icdCount = 0;
					for (const rawDict of icd10List) {
						const dict = toCachedIcd10OrNull(rawDict);
						if (dict && !inMemoryIcd10Map.has(dict.dictionaryKey)) {
							setBoundedInMemoryMap(inMemoryIcd10Map, dict.dictionaryKey, dict);
						}
						if (++icdCount % 40 === 0) await yieldToMainThread();
					}
				} catch (err) {
					logger.warn("[OfflineStorage] Prewarm ICD-10 warning:", err);
				}
			}
			await yieldToMainThread();

			// 5. Pre-warm patients cache
			if (db.objectStoreNames.contains(PATIENTS_CACHE_STORE_NAME)) {
				try {
					const tx = db.transaction(PATIENTS_CACHE_STORE_NAME, "readonly");
					const store = tx.objectStore(PATIENTS_CACHE_STORE_NAME);
					const req = store.getAll();
					const patients = await new Promise<unknown[]>((resolve, reject) => {
						req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
						req.onerror = () => reject(req.error);
					});
					let ptCount = 0;
					for (const rawPt of patients) {
						const pt = toCachedPatientCardOrNull(rawPt);
						if (pt && !inMemoryPatientsMap.has(pt.patientId)) {
							setBoundedInMemoryMap(inMemoryPatientsMap, pt.patientId, pt);
						}
						if (++ptCount % 40 === 0) await yieldToMainThread();
					}
				} catch (err) {
					logger.warn("[OfflineStorage] Prewarm patients warning:", err);
				}
			}
			await yieldToMainThread();

			// 6. Pre-warm odontograms cache
			if (db.objectStoreNames.contains(ODONTOGRAM_CACHE_STORE_NAME)) {
				try {
					const tx = db.transaction(ODONTOGRAM_CACHE_STORE_NAME, "readonly");
					const store = tx.objectStore(ODONTOGRAM_CACHE_STORE_NAME);
					const req = store.getAll();
					const odontograms = await new Promise<unknown[]>((resolve, reject) => {
						req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
						req.onerror = () => reject(req.error);
					});
					let odCount = 0;
					for (const rawOd of odontograms) {
						const od = toCachedOdontogramOrNull(rawOd);
						if (od && !inMemoryOdontogramsMap.has(od.patientId)) {
							setBoundedInMemoryMap(inMemoryOdontogramsMap, od.patientId, od);
						}
						if (++odCount % 40 === 0) await yieldToMainThread();
					}
				} catch (err) {
					logger.warn("[OfflineStorage] Prewarm odontograms warning:", err);
				}
			}
			await yieldToMainThread();

			isPrewarmComplete = true;
			void ensureOfflineStorageQuotaProtectionOnce().catch((err: unknown) => {
				logger.warn("[OfflineStorage] Quota guard check after prewarm failed:", err);
			});
			logger.info("[OfflineStorage] 0-seek L1 RAM pre-warming completed successfully.");
		} catch (err) {
			logger.warn("[OfflineStorage] Prewarm general error:", err);
		} finally {
			prewarmPromise = null;
		}
	})();

	return prewarmPromise;
}

export function isOfflineCachePrewarmed(): boolean {
	return isPrewarmComplete;
}
