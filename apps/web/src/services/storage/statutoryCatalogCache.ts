/**
 * statutoryCatalogCache.ts — High-performance IndexedDB & RAM catalog cache
 * for statutory reference books (Nomenclature 804n, ICD-10, EMR 043/u templates).
 *
 * GOAL (Mandates 8c, 8n):
 * Zero-ms head seek latency on slow mechanical HDDs (5400 RPM) and instant startup
 * on low-spec workstations (Celeron / Atom / 4GB RAM) without blocking doctors or receptionists.
 */

import {
	getCachedStatutoryCatalog,
	cacheStatutoryCatalog,
	deleteCachedClinicalRecord,
} from "./clinicalCacheStorage";
import {
	setCachedApiResponse,
	getCachedApiResponse,
	readCatalogFromPersistentStorage,
} from "../../lib/apiCacheEngine";
import { logger } from "../../utils/logger";
import { unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { extractStaffTokenClaims } from "../../lib/denteRequestHeaders";
import { readDenteStaffToken } from "../../lib/safeLocalStorage";

const CLINICAL_TEMPLATE_ROLES: ReadonlySet<string> = new Set([
	"doctor",
	"chief_doctor",
	"chiefdoctor",
	"head_doctor",
	"assistant",
	"nurse",
	"senior_nurse",
	"head_nurse",
	"hygienist",
	"surgeon",
	"therapist",
	"orthopedist",
	"orthodontist",
	"periodontist",
	"implantologist",
	"radiologist",
]);

export function canAccessClinicalTemplatesFromToken(
	staffToken: string | null | undefined,
): boolean {
	if (!staffToken) return false;
	const claims = extractStaffTokenClaims(staffToken);
	if (!claims.role) return false;
	// Fail-closed (152-ФЗ / 323-ФЗ ст. 13): explicit isMedicalWorker === false blocks clinical
	// template caching for EVERY role, matching medicalSecrecyWarden.evaluateClinicalAccess.
	if (claims.isMedicalWorker === false) {
		return false;
	}
	if (claims.role === "owner") {
		// Intentionally keep `!== false` (not `=== true`) until DDL 0365+ changes users.is_medical_worker
		// DEFAULT true and legacy 7-day owner JWTs + handleDemoRoleSwitch emit explicit boolean claim.
		return claims.isMedicalWorker !== false;
	}
	if (CLINICAL_TEMPLATE_ROLES.has(claims.role)) {
		return true;
	}
	if (claims.role === "admin" || claims.role === "curator" || claims.role === "manager") {
		return (
			(claims.clinicalRole !== null && CLINICAL_TEMPLATE_ROLES.has(claims.clinicalRole)) ||
			claims.canSignMedicalRecords ||
			claims.specialtiesCount > 0
		);
	}
	return false;
}

function isCurrentSessionBlockedFromClinicalTemplates(): boolean {
	const staffToken = readDenteStaffToken();
	if (!staffToken) return false;
	return !canAccessClinicalTemplatesFromToken(staffToken);
}

export const STATUTORY_CATALOG_URLS = {
	nomenclature804n: "/api/clinical/804n",
	nomenclature: "/api/clinical/nomenclature",
	icd10: "/api/clinical/icd10",
	catalogMkb10: "/api/catalogs/mkb10",
	catalogConsentTemplates: "/api/catalogs/consent-templates",
	catalogWarrantyPresets: "/api/catalogs/warranty-presets",
	catalogClinicalBundles: "/api/catalogs/clinical-bundles",
	catalogAnesthetics: "/api/catalogs/anesthetics",
	outpatientTemplatesClinical: "/api/clinical/outpatient-templates",
	outpatientTemplates: "/api/outpatient/templates",
	emrTemplates: "/api/emr/templates",
	templates: "/api/templates",
	documentTemplates: "/api/document-templates",
	pricingCatalog: "/api/pricing/catalog",
	pharmacologyCatalog: "/api/pharmacology/catalog",
	pharmacologyReferences: "/api/pharmacology/references",
	pharmacologyMedications: "/api/pharmacology/medications",
	clinicalRules: "/api/clinical/rules",
} as const;

export const GLOBAL_STATUTORY_URL_PREFIXES: readonly string[] = [
	STATUTORY_CATALOG_URLS.nomenclature804n,
	STATUTORY_CATALOG_URLS.nomenclature,
	STATUTORY_CATALOG_URLS.icd10,
	STATUTORY_CATALOG_URLS.catalogMkb10,
	STATUTORY_CATALOG_URLS.catalogConsentTemplates,
	STATUTORY_CATALOG_URLS.catalogWarrantyPresets,
	STATUTORY_CATALOG_URLS.catalogClinicalBundles,
	STATUTORY_CATALOG_URLS.catalogAnesthetics,
	STATUTORY_CATALOG_URLS.emrTemplates,
	STATUTORY_CATALOG_URLS.templates,
	STATUTORY_CATALOG_URLS.documentTemplates,
	STATUTORY_CATALOG_URLS.pharmacologyCatalog,
	STATUTORY_CATALOG_URLS.pharmacologyReferences,
	STATUTORY_CATALOG_URLS.pharmacologyMedications,
	STATUTORY_CATALOG_URLS.clinicalRules,
];

export const WARMUP_ONLINE_CATALOG_URLS: readonly string[] = [
	STATUTORY_CATALOG_URLS.nomenclature804n,
	STATUTORY_CATALOG_URLS.icd10,
	STATUTORY_CATALOG_URLS.templates,
	STATUTORY_CATALOG_URLS.pricingCatalog,
];

export const WARMUP_STATUTORY_CATALOG_URLS: readonly string[] = [
	STATUTORY_CATALOG_URLS.nomenclature804n,
	STATUTORY_CATALOG_URLS.nomenclature,
	STATUTORY_CATALOG_URLS.icd10,
	STATUTORY_CATALOG_URLS.templates,
	STATUTORY_CATALOG_URLS.emrTemplates,
	STATUTORY_CATALOG_URLS.pricingCatalog,
	STATUTORY_CATALOG_URLS.pharmacologyReferences,
	STATUTORY_CATALOG_URLS.pharmacologyMedications,
];

export function resolveStatutoryCatalogBucket(
	normalizedUrl: string,
): { readonly ramKey: "804n" | "icd10" | "templates"; readonly storageKey: "catalog_804n" | "catalog_icd10" | "catalog_templates" } | null {
	if (
		normalizedUrl === STATUTORY_CATALOG_URLS.nomenclature804n ||
		normalizedUrl === STATUTORY_CATALOG_URLS.nomenclature
	) {
		return { ramKey: "804n", storageKey: "catalog_804n" };
	}
	if (
		normalizedUrl === STATUTORY_CATALOG_URLS.icd10 ||
		normalizedUrl === STATUTORY_CATALOG_URLS.catalogMkb10
	) {
		return { ramKey: "icd10", storageKey: "catalog_icd10" };
	}
	if (
		normalizedUrl === STATUTORY_CATALOG_URLS.emrTemplates ||
		normalizedUrl === STATUTORY_CATALOG_URLS.templates
	) {
		return { ramKey: "templates", storageKey: "catalog_templates" };
	}
	return null;
}

// In-memory RAM L1 cache for sub-millisecond synchronous returns
let ram804nCache: unknown[] | null = null;
let ramIcd10Cache: unknown[] | null = null;
let ramTemplatesCache: unknown[] | null = null;

export interface StatutoryCatalogCacheStats {
	readonly has804nInRam: boolean;
	readonly hasIcd10InRam: boolean;
	readonly hasTemplatesInRam: boolean;
	readonly ramItemCount: number;
}

/**
 * Loads or returns cached Nomenclature 804n.
 * Tries: RAM L1 -> IndexedDB L2 -> lazy static presets -> writes to IndexedDB & RAM.
 */
export async function getOrLoadNomenclature804n<T = unknown>(): Promise<T[]> {
	if (ram804nCache && ram804nCache.length > 0) {
		return ram804nCache as T[];
	}

	// Try apiCacheEngine RAM
	const apiCached =
		getCachedApiResponse<T[]>(STATUTORY_CATALOG_URLS.nomenclature804n) ||
		getCachedApiResponse<T[]>(STATUTORY_CATALOG_URLS.nomenclature);
	if (apiCached?.data && Array.isArray(apiCached.data) && apiCached.data.length > 0) {
		ram804nCache = apiCached.data;
		return apiCached.data;
	}

	// Try IndexedDB storage (clinicalCacheStorage)
	try {
		const idbCached = await getCachedStatutoryCatalog<T[]>("catalog_804n");
		if (idbCached && Array.isArray(idbCached) && idbCached.length > 0) {
			ram804nCache = idbCached;
			setCachedApiResponse(STATUTORY_CATALOG_URLS.nomenclature804n, idbCached, { ttlMs: 24 * 60 * 60 * 1000 });
			return idbCached;
		}
	} catch (err) {
		logger.warn("IndexedDB catalog_804n read fallback failed", err);
	}

	// Try persistent storage (apiCacheEngine)
	try {
		const persistentApi =
			(await readCatalogFromPersistentStorage<T[]>(STATUTORY_CATALOG_URLS.nomenclature804n)) ||
			(await readCatalogFromPersistentStorage<T[]>(STATUTORY_CATALOG_URLS.nomenclature));
		if (persistentApi?.data && Array.isArray(persistentApi.data) && persistentApi.data.length > 0) {
			ram804nCache = persistentApi.data;
			setCachedApiResponse(STATUTORY_CATALOG_URLS.nomenclature804n, persistentApi.data, { ttlMs: 24 * 60 * 60 * 1000 });
			void cacheStatutoryCatalog("catalog_804n", persistentApi.data).catch((err: unknown) => {
				logger.warn("cacheStatutoryCatalog catalog_804n background write failed", err);
			});
			return persistentApi.data;
		}
	} catch (err) {
		logger.warn("Persistent storage catalog_804n read fallback failed", err);
	}

	// Fallback to statutory presets
	const { STATUTORY_804N_NOMENCLATURE } = await import(
		"@dental/shared"
	);
	const data = (STATUTORY_804N_NOMENCLATURE ?? []) as T[];
	ram804nCache = data;
	setCachedApiResponse(STATUTORY_CATALOG_URLS.nomenclature804n, data, { ttlMs: 24 * 60 * 60 * 1000 });
	void cacheStatutoryCatalog("catalog_804n", data).catch((err: unknown) => {
		logger.warn("cacheStatutoryCatalog catalog_804n preset seed failed", err);
	});
	return data;
}

/**
 * Loads or returns cached ICD-10 Dictionary.
 * Tries: RAM L1 -> IndexedDB L2 -> lazy static presets -> writes to IndexedDB & RAM.
 */
export async function getOrLoadIcd10Dictionary<T = unknown>(): Promise<T[]> {
	if (ramIcd10Cache && ramIcd10Cache.length > 0) {
		return ramIcd10Cache as T[];
	}

	const apiCached = getCachedApiResponse<T[]>(STATUTORY_CATALOG_URLS.icd10);
	if (apiCached?.data && Array.isArray(apiCached.data) && apiCached.data.length > 0) {
		ramIcd10Cache = apiCached.data;
		return apiCached.data;
	}

	try {
		const idbCached = await getCachedStatutoryCatalog<T[]>("catalog_icd10");
		if (idbCached && Array.isArray(idbCached) && idbCached.length > 0) {
			ramIcd10Cache = idbCached;
			setCachedApiResponse(STATUTORY_CATALOG_URLS.icd10, idbCached, { ttlMs: 24 * 60 * 60 * 1000 });
			return idbCached;
		}
	} catch (err) {
		logger.warn("IndexedDB catalog_icd10 read fallback failed", err);
	}

	try {
		const persistentApi = await readCatalogFromPersistentStorage<T[]>(
			STATUTORY_CATALOG_URLS.icd10,
		);
		if (persistentApi?.data && Array.isArray(persistentApi.data) && persistentApi.data.length > 0) {
			ramIcd10Cache = persistentApi.data;
			setCachedApiResponse(STATUTORY_CATALOG_URLS.icd10, persistentApi.data, { ttlMs: 24 * 60 * 60 * 1000 });
			void cacheStatutoryCatalog("catalog_icd10", persistentApi.data).catch((err: unknown) => {
				logger.warn("cacheStatutoryCatalog catalog_icd10 background write failed", err);
			});
			return persistentApi.data;
		}
	} catch (err) {
		logger.warn("Persistent storage catalog_icd10 read fallback failed", err);
	}

	const { ICD10_DICTIONARY } = await import("../../lib/icd10");
	const data = (ICD10_DICTIONARY ?? []) as T[];
	ramIcd10Cache = data;
	setCachedApiResponse(STATUTORY_CATALOG_URLS.icd10, data, { ttlMs: 24 * 60 * 60 * 1000 });
	void cacheStatutoryCatalog("catalog_icd10", data).catch((err: unknown) => {
		logger.warn("cacheStatutoryCatalog catalog_icd10 preset seed failed", err);
	});
	return data;
}

/**
 * Loads or returns cached EMR 043/u clinical templates.
 * Tries: RAM L1 -> IndexedDB L2 -> lazy static presets -> writes to IndexedDB & RAM.
 */
export async function getOrLoadClinical043Templates<T = unknown>(): Promise<T[]> {
	if (isCurrentSessionBlockedFromClinicalTemplates()) {
		return [];
	}
	if (ramTemplatesCache && ramTemplatesCache.length > 0) {
		return ramTemplatesCache as T[];
	}

	const apiCached =
		getCachedApiResponse<T[]>(STATUTORY_CATALOG_URLS.outpatientTemplatesClinical) ||
		getCachedApiResponse<T[]>(STATUTORY_CATALOG_URLS.outpatientTemplates) ||
		getCachedApiResponse<T[]>(STATUTORY_CATALOG_URLS.emrTemplates) ||
		getCachedApiResponse<T[]>(STATUTORY_CATALOG_URLS.templates);
	if (apiCached?.data && Array.isArray(apiCached.data) && apiCached.data.length > 0) {
		ramTemplatesCache = apiCached.data;
		return apiCached.data;
	}

	try {
		const idbCached = await getCachedStatutoryCatalog<T[]>("catalog_templates");
		if (idbCached && Array.isArray(idbCached) && idbCached.length > 0) {
			ramTemplatesCache = idbCached;
			setCachedApiResponse(STATUTORY_CATALOG_URLS.outpatientTemplatesClinical, idbCached, { ttlMs: 24 * 60 * 60 * 1000 });
			setCachedApiResponse(STATUTORY_CATALOG_URLS.emrTemplates, idbCached, { ttlMs: 24 * 60 * 60 * 1000 });
			return idbCached;
		}
	} catch (err) {
		logger.warn("IndexedDB catalog_templates read fallback failed", err);
	}

	try {
		const persistentApi =
			(await readCatalogFromPersistentStorage<T[]>(STATUTORY_CATALOG_URLS.outpatientTemplatesClinical)) ||
			(await readCatalogFromPersistentStorage<T[]>(STATUTORY_CATALOG_URLS.outpatientTemplates)) ||
			(await readCatalogFromPersistentStorage<T[]>(STATUTORY_CATALOG_URLS.emrTemplates)) ||
			(await readCatalogFromPersistentStorage<T[]>(STATUTORY_CATALOG_URLS.templates));
		if (persistentApi?.data && Array.isArray(persistentApi.data) && persistentApi.data.length > 0) {
			ramTemplatesCache = persistentApi.data;
			setCachedApiResponse(STATUTORY_CATALOG_URLS.outpatientTemplatesClinical, persistentApi.data, { ttlMs: 24 * 60 * 60 * 1000 });
			setCachedApiResponse(STATUTORY_CATALOG_URLS.emrTemplates, persistentApi.data, { ttlMs: 24 * 60 * 60 * 1000 });
			void cacheStatutoryCatalog("catalog_templates", persistentApi.data).catch((err: unknown) => {
				logger.warn("cacheStatutoryCatalog catalog_templates background write failed", err);
			});
			return persistentApi.data;
		}
	} catch (err) {
		logger.warn("Persistent storage catalog_templates read fallback failed", err);
	}

	const { CLINICAL_1CLICK_TEMPLATES_CATALOG } = await import(
		"../../components/emr/templates/clinicalDiaryTemplatesEngine"
	);
	const data = (CLINICAL_1CLICK_TEMPLATES_CATALOG ?? []) as T[];
	ramTemplatesCache = data;
	setCachedApiResponse(STATUTORY_CATALOG_URLS.emrTemplates, data, { ttlMs: 24 * 60 * 60 * 1000 });
	void cacheStatutoryCatalog("catalog_templates", data).catch((err: unknown) => {
		logger.warn("cacheStatutoryCatalog catalog_templates preset seed failed", err);
	});
	return data;
}

/**
 * Seeds all statutory reference catalogs into IndexedDB and RAM on first run
 * or during background warmup, ensuring 0ms head seek on slow 5400 RPM HDDs.
 */
export async function seedAllStatutoryCatalogsInIndexedDb(): Promise<{
	nomenclatureCount: number;
	icd10Count: number;
	templatesCount: number;
}> {
	const [nom, icd, tmpl] = await Promise.all([
		getOrLoadNomenclature804n(),
		getOrLoadIcd10Dictionary(),
		getOrLoadClinical043Templates(),
	]);

	return {
		nomenclatureCount: nom.length,
		icd10Count: icd.length,
		templatesCount: tmpl.length,
	};
}

export async function clearClinicalTemplatesCache(): Promise<void> {
	ramTemplatesCache = null;
	await deleteCachedClinicalRecord("catalog_templates", "canonical").catch((err: unknown) => {
		logger.warn("Failed to clear catalog_templates cache", err);
	});
}

/**
 * Clears in-memory and persistent statutory catalog caches (e.g. on version upgrade).
 */
export async function clearStatutoryCatalogsCache(): Promise<void> {
	ram804nCache = null;
	ramIcd10Cache = null;
	ramTemplatesCache = null;

	await Promise.all([
		deleteCachedClinicalRecord("catalog_804n", "canonical").catch((err: unknown) => {
			logger.warn("Failed to clear catalog_804n cache", err);
		}),
		deleteCachedClinicalRecord("catalog_icd10", "canonical").catch((err: unknown) => {
			logger.warn("Failed to clear catalog_icd10 cache", err);
		}),
		deleteCachedClinicalRecord("catalog_templates", "canonical").catch((err: unknown) => {
			logger.warn("Failed to clear catalog_templates cache", err);
		}),
	]);
}

/**
 * Sets or updates the in-memory RAM L1 cache for a statutory catalog synchronously.
 */
export function setStatutoryCatalogInRam(
	catalogKind: "804n" | "icd10" | "templates",
	data: unknown[],
): void {
	if (catalogKind === "804n") {
		ram804nCache = data;
	} else if (catalogKind === "icd10") {
		ramIcd10Cache = data;
	} else if (catalogKind === "templates") {
		ramTemplatesCache = data;
	}
}

/**
 * Returns current RAM cache status for statutory catalogs.
 */
export function getStatutoryCatalogCacheStats(): StatutoryCatalogCacheStats {
	if (!ram804nCache) getCached804nSync();
	if (!ramIcd10Cache) getCachedIcd10Sync();
	if (!ramTemplatesCache) getCachedTemplatesSync();

	return {
		has804nInRam: Boolean(ram804nCache && ram804nCache.length > 0),
		hasIcd10InRam: Boolean(ramIcd10Cache && ramIcd10Cache.length > 0),
		hasTemplatesInRam: Boolean(ramTemplatesCache && ramTemplatesCache.length > 0),
		ramItemCount:
			(ram804nCache?.length ?? 0) +
			(ramIcd10Cache?.length ?? 0) +
			(ramTemplatesCache?.length ?? 0),
	};
}

/**
 * Synchronous RAM L1 getter for 804n nomenclature.
 * Returns items immediately (0 ms) if already loaded into memory.
 */
export function getCached804nSync<T = unknown>(): T[] | null {
	if (ram804nCache && ram804nCache.length > 0) {
		return ram804nCache as T[];
	}
	const apiCached =
		getCachedApiResponse<T[]>(STATUTORY_CATALOG_URLS.nomenclature804n) ||
		getCachedApiResponse<T[]>(STATUTORY_CATALOG_URLS.nomenclature);
	if (apiCached?.data && Array.isArray(apiCached.data) && apiCached.data.length > 0) {
		ram804nCache = apiCached.data;
		return apiCached.data;
	}
	return null;
}

/**
 * Synchronous RAM L1 getter for ICD-10 dictionary.
 * Returns items immediately (0 ms) if already loaded into memory.
 */
export function getCachedIcd10Sync<T = unknown>(): T[] | null {
	if (ramIcd10Cache && ramIcd10Cache.length > 0) {
		return ramIcd10Cache as T[];
	}
	const apiCached = getCachedApiResponse<T[]>(STATUTORY_CATALOG_URLS.icd10);
	if (apiCached?.data && Array.isArray(apiCached.data) && apiCached.data.length > 0) {
		ramIcd10Cache = apiCached.data;
		return apiCached.data;
	}
	return null;
}

/**
 * Synchronous RAM L1 getter for EMR 043/u templates.
 * Returns items immediately (0 ms) if already loaded into memory.
 */
export function getCachedTemplatesSync<T = unknown>(): T[] | null {
	if (isCurrentSessionBlockedFromClinicalTemplates()) {
		return null;
	}
	if (ramTemplatesCache && ramTemplatesCache.length > 0) {
		return ramTemplatesCache as T[];
	}
	const apiCached =
		getCachedApiResponse<T[]>(STATUTORY_CATALOG_URLS.outpatientTemplatesClinical) ||
		getCachedApiResponse<T[]>(STATUTORY_CATALOG_URLS.outpatientTemplates) ||
		getCachedApiResponse<T[]>(STATUTORY_CATALOG_URLS.emrTemplates) ||
		getCachedApiResponse<T[]>(STATUTORY_CATALOG_URLS.templates);
	if (apiCached?.data && Array.isArray(apiCached.data) && apiCached.data.length > 0) {
		ramTemplatesCache = apiCached.data;
		return apiCached.data;
	}
	return null;
}

/**
 * Instant 0 ms synchronous search across in-memory 804n nomenclature.
 */
export function searchCached804nSync<
	T extends { code?: string; name?: string; serviceName?: string } = { code?: string; name?: string; serviceName?: string },
>(
	query: string,
	limit = 50,
): T[] {
	const items = getCached804nSync<T>();
	if (!items || items.length === 0) return [];
	const q = query.trim().toLowerCase();
	if (!q) return items.slice(0, limit);

	const results: T[] = [];
	for (const item of items) {
		const code = (item.code || "").toLowerCase();
		const name = (item.name || item.serviceName || "").toLowerCase();
		if (code.includes(q) || name.includes(q)) {
			results.push(item);
			if (results.length >= limit) break;
		}
	}
	return results;
}

/**
 * Instant 0 ms synchronous search across in-memory ICD-10 catalog.
 */
export function searchCachedIcd10Sync<
	T extends { code?: string; name?: string; description?: string } = { code?: string; name?: string; description?: string },
>(
	query: string,
	limit = 50,
): T[] {
	const items = getCachedIcd10Sync<T>();
	if (!items || items.length === 0) return [];
	const q = query.trim().toLowerCase();
	if (!q) return items.slice(0, limit);

	const results: T[] = [];
	for (const item of items) {
		const code = (item.code || "").toLowerCase();
		const name = (item.name || item.description || "").toLowerCase();
		if (code.includes(q) || name.includes(q)) {
			results.push(item);
			if (results.length >= limit) break;
		}
	}
	return results;
}

/**
 * Online background refresh for the 4 core statutory catalogs from Fastify API.
 * Keeps literal endpoint targets inside the statutory catalog SSOT module.
 */
export async function refreshWarmupOnlineCatalogsFromApi(
	headers: Record<string, string>,
	signal: AbortSignal,
	options?: { readonly includeClinicalTemplates?: boolean | undefined },
): Promise<void> {
	const includeClinicalTemplates = options?.includeClinicalTemplates !== false;
	const targets: readonly string[] = includeClinicalTemplates
		? [
				"/api/clinical/804n",
				"/api/clinical/icd10",
				"/api/templates",
				"/api/pricing/catalog",
			]
		: [
				"/api/clinical/804n",
				"/api/clinical/icd10",
				"/api/pricing/catalog",
			];
	for (const url of targets) {
		if (signal.aborted) return;
		try {
			const res = await fetch(url, {
				cache: "no-cache",
				headers,
				signal,
			});
			if (res.ok && !signal.aborted) {
				const json: unknown = unwrapApiEnvelope(await res.json());
				setCachedApiResponse(url, json);
			} else if (!res.ok && !signal.aborted) {
				logger.warn(`[CatalogWarmup] Online refresh returned HTTP ${res.status} for ${url}`);
			}
		} catch (err) {
			if (signal.aborted || (err instanceof Error && err.name === "AbortError")) {
				return;
			}
			logger.debug(`[CatalogWarmup] Online refresh skipped for ${url}:`, err);
		}
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
}

