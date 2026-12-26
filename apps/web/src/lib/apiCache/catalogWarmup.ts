/**
 * catalogWarmup.ts — Layer 3.5: Гидратация и прогрев регламентных справочников клиники.
 *
 * Наполняет L1 RAM кэш данными из IndexedDB при старте приложения (0 мс seek time)
 * и осуществляет фоновый прогрев нормативной базы Минздрава 804н, МКБ-10 и шаблонов 043/у.
 */

import type {
	CachedApiResponse,
	WarmupCatalogResult,
} from "./types";
import {
	CATALOG_STORE_NAME,
	openCatalogDb,
} from "./persistentStorage";
import {
	getApiCache,
	getCachedApiResponse,
	invalidateApiCache,
	setCachedApiResponse,
} from "./cacheEngineCore";
import { getDenteAuthHeaders, extractStaffTokenClaims } from "../denteRequestHeaders";
import { readDenteClinicToken, readDenteStaffToken } from "../safeLocalStorage";
import { logger } from "../../utils/logger";
import {
	canAccessClinicalTemplatesFromToken,
	clearClinicalTemplatesCache,
	refreshWarmupOnlineCatalogsFromApi,
	resolveStatutoryCatalogBucket,
	STATUTORY_CATALOG_URLS,
	WARMUP_STATUTORY_CATALOG_URLS,
} from "../../services/storage/statutoryCatalogCache";

/**
 * Гидратирует сохраненные справочники из IndexedDB в оперативную память (L1 RAM кэш).
 * Обеспечивает 0 мс seek time при старте приложения даже при медленном HDD 5400 RPM.
 */
export async function hydrateCatalogsFromPersistentStorage(): Promise<number> {
	let hydratedCount = 0;
	const db = await openCatalogDb();
	if (db) {
		try {
			const entries = await new Promise<CachedApiResponse<unknown>[]>((resolve) => {
				const tx = db.transaction(CATALOG_STORE_NAME, "readonly");
				const store = tx.objectStore(CATALOG_STORE_NAME);
				const req = store.getAll();
				req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as CachedApiResponse<unknown>[]) : []);
				req.onerror = () => resolve([]);
			});

			const now = Date.now();
			let count = 0;
			for (const entry of entries) {
				if (entry && entry.url) {
					if (entry.ttlMs === null || now <= entry.timestamp + entry.ttlMs) {
						if (!getApiCache().has(entry.url)) {
							getApiCache().set(entry.url, entry, entry.ttlMs);
							hydratedCount++;
						}
						// Synchronize L1 RAM statutory catalog cache for instant 0 ms access
						if (Array.isArray(entry.data) && entry.data.length > 0) {
							const bucket = resolveStatutoryCatalogBucket(entry.url);
							if (bucket) {
								try {
									const { setStatutoryCatalogInRam } = await import("../../services/storage/statutoryCatalogCache");
									setStatutoryCatalogInRam(bucket.ramKey, entry.data);
								} catch (err) {
									logger.warn(`[CatalogWarmup] ${bucket.ramKey} RAM hydration failed:`, err);
								}
							}
						}
					}
				}
				if (++count % 25 === 0) {
					// Yield to main thread on Celeron CPU to prevent UI micro-stutters
					await new Promise((resolve) => {
						if (typeof window !== "undefined" && "requestIdleCallback" in window) {
							window.requestIdleCallback(() => resolve(undefined), { timeout: 16 });
						} else {
							setTimeout(resolve, 0);
						}
					});
				}
			}
		} catch (err) {
			logger.warn("[CatalogWarmup] Local cache hydration failed:", err);
		}
	}

	return hydratedCount;
}

/**
 * Прогрев и наполнение регламентных справочников (Номенклатура 804н, МКБ-10, шаблоны 043/у)
 * в фоновом режиме (requestIdleCallback) с обязательным кэшированием в IndexedDB.
 * Гарантирует, что переключение вкладок на бюджетных ПК с медленным 5400 RPM HDD
 * не вызывает дискового троттлинга (HDD Thrashing) и блокирующих ожиданий.
 */
let activeWarmupController: AbortController | null = null;
let authWarmupSyncAttached = false;
let lastWarmupRoleSignature: string | null = null;

function buildWarmupRoleSignature(staffToken: string | null | undefined): string | null {
	if (!staffToken) return null;
	const claims = extractStaffTokenClaims(staffToken);
	const canTemplates = canAccessClinicalTemplatesFromToken(staffToken);
	return `${claims.role ?? "none"}:${claims.userId ?? "anon"}:${canTemplates ? "1" : "0"}`;
}

function syncWarmupForCurrentAuth(): void {
	if (typeof window === "undefined") return;
	const staffToken = readDenteStaffToken();
	const clinicToken = readDenteClinicToken();
	if (!staffToken || !clinicToken) {
		activeWarmupController?.abort();
		activeWarmupController = null;
		lastWarmupRoleSignature = null;
		invalidateApiCache(/^\/api\/(?:emr\/)?templates/i);
		void clearClinicalTemplatesCache();
		return;
	}
	const includeClinicalTemplates = canAccessClinicalTemplatesFromToken(staffToken);
	const nextSignature = buildWarmupRoleSignature(staffToken);
	if (!includeClinicalTemplates) {
		invalidateApiCache(/^\/api\/(?:emr\/)?templates/i);
		void clearClinicalTemplatesCache();
	}
	if (nextSignature === lastWarmupRoleSignature) {
		return;
	}
	lastWarmupRoleSignature = nextSignature;
	activeWarmupController?.abort();
	const controller = new AbortController();
	activeWarmupController = controller;
	if (includeClinicalTemplates && typeof navigator !== "undefined" && navigator.onLine) {
		void refreshWarmupOnlineCatalogsFromApi(getDenteAuthHeaders(), controller.signal, {
			includeClinicalTemplates: true,
		});
	}
}

function ensureAuthWarmupSyncAttached(): void {
	if (authWarmupSyncAttached || typeof window === "undefined") return;
	authWarmupSyncAttached = true;
	window.addEventListener("dente:auth-updated", syncWarmupForCurrentAuth);
	window.addEventListener("dente:staff-session-switched", syncWarmupForCurrentAuth);
}

function refreshOnlineCatalogs(controller: AbortController): void {
	ensureAuthWarmupSyncAttached();
	const refreshOnline = async () => {
		if (controller.signal.aborted) return;
		const clinicToken = readDenteClinicToken();
		const staffToken = readDenteStaffToken();
		// Skip online refresh before staff & clinic authentication tokens exist to avoid 401/403 console noise
		if (!staffToken || !clinicToken) {
			return;
		}
		const includeClinicalTemplates = canAccessClinicalTemplatesFromToken(staffToken);
		lastWarmupRoleSignature = buildWarmupRoleSignature(staffToken);
		if (!includeClinicalTemplates) {
			invalidateApiCache(/^\/api\/(?:emr\/)?templates/i);
			await clearClinicalTemplatesCache();
		}
		await refreshWarmupOnlineCatalogsFromApi(getDenteAuthHeaders(), controller.signal, {
			includeClinicalTemplates,
		});
	};

	if ("requestIdleCallback" in window && typeof window.requestIdleCallback === "function") {
		window.requestIdleCallback(() => void refreshOnline(), {
			timeout: 12000,
		});
	} else {
		window.setTimeout(() => void refreshOnline(), 6000);
	}
}

export async function warmupStatutoryCatalogs(): Promise<WarmupCatalogResult> {
	// 1. Сначала поднимаем всё, что уже сохранено в IndexedDB, в L1 RAM кэш (0 мс доступ)
	const hydratedFromStorage = await hydrateCatalogsFromPersistentStorage();
	let newlySeeded = 0;

	// Проверяем, есть ли отсутствующие справочники в L1 кэше
	const missingUrls = WARMUP_STATUTORY_CATALOG_URLS.filter((url) => {
		const cached = getCachedApiResponse(url);
		return !cached;
	});

	if (missingUrls.length > 0) {
		// Ленивый импорт канонических данных во время idle (не раздувает стартовый бандл)
		try {
			// 2.1 Номенклатура 804н и каталог услуг
			if (
				missingUrls.includes(STATUTORY_CATALOG_URLS.nomenclature804n) ||
				missingUrls.includes(STATUTORY_CATALOG_URLS.nomenclature) ||
				missingUrls.includes(STATUTORY_CATALOG_URLS.pricingCatalog)
			) {
				const { STATUTORY_804N_NOMENCLATURE } = await import(
					"@dental/shared"
				);
				if (STATUTORY_804N_NOMENCLATURE && STATUTORY_804N_NOMENCLATURE.length > 0) {
					if (!getCachedApiResponse(STATUTORY_CATALOG_URLS.nomenclature804n)) {
						setCachedApiResponse(STATUTORY_CATALOG_URLS.nomenclature804n, STATUTORY_804N_NOMENCLATURE, {
							ttlMs: 30 * 60 * 1000,
						});
						newlySeeded++;
					}
					if (!getCachedApiResponse(STATUTORY_CATALOG_URLS.nomenclature)) {
						setCachedApiResponse(STATUTORY_CATALOG_URLS.nomenclature, STATUTORY_804N_NOMENCLATURE, {
							ttlMs: 30 * 60 * 1000,
						});
						newlySeeded++;
					}
					if (!getCachedApiResponse(STATUTORY_CATALOG_URLS.pricingCatalog)) {
						setCachedApiResponse(STATUTORY_CATALOG_URLS.pricingCatalog, STATUTORY_804N_NOMENCLATURE, {
							ttlMs: 15 * 60 * 1000,
						});
						newlySeeded++;
					}
				}
			}

			// 2.2 Справочник диагнозов МКБ-10
			if (missingUrls.includes(STATUTORY_CATALOG_URLS.icd10)) {
				const { ICD10_DICTIONARY } = await import("../icd10");
				if (ICD10_DICTIONARY && ICD10_DICTIONARY.length > 0) {
					if (!getCachedApiResponse(STATUTORY_CATALOG_URLS.icd10)) {
						setCachedApiResponse(STATUTORY_CATALOG_URLS.icd10, ICD10_DICTIONARY, {
							ttlMs: 30 * 60 * 1000,
						});
						newlySeeded++;
					}
				}
			}

			// 2.3 Шаблоны дневников ЭМК (043/у)
			if (
				missingUrls.includes(STATUTORY_CATALOG_URLS.templates) ||
				missingUrls.includes(STATUTORY_CATALOG_URLS.emrTemplates)
			) {
				const { CLINICAL_1CLICK_TEMPLATES_CATALOG } = await import(
					"../../components/emr/templates/clinicalDiaryTemplatesEngine"
				);
				if (
					CLINICAL_1CLICK_TEMPLATES_CATALOG &&
					CLINICAL_1CLICK_TEMPLATES_CATALOG.length > 0
				) {
					if (!getCachedApiResponse(STATUTORY_CATALOG_URLS.templates)) {
						setCachedApiResponse(STATUTORY_CATALOG_URLS.templates, CLINICAL_1CLICK_TEMPLATES_CATALOG, {
							ttlMs: 20 * 60 * 1000,
						});
						newlySeeded++;
					}
					if (!getCachedApiResponse(STATUTORY_CATALOG_URLS.emrTemplates)) {
						setCachedApiResponse(
							STATUTORY_CATALOG_URLS.emrTemplates,
							CLINICAL_1CLICK_TEMPLATES_CATALOG,
							{ ttlMs: 20 * 60 * 1000 },
						);
						newlySeeded++;
					}
				}
			}
		} catch (err) {
			logger.warn("[CatalogWarmup] Fallback static catalog preload failed:", err);
		}

		// 2.4 Гарантированное сохранение в хранилище IndexedDB для 0 мс запуска на 5400 RPM HDD
		try {
			const { seedAllStatutoryCatalogsInIndexedDb } = await import(
				"../../services/storage/statutoryCatalogCache"
			);
			void seedAllStatutoryCatalogsInIndexedDb().catch((seedErr) => {
				logger.warn("[CatalogWarmup] Background IDB seeding failed:", seedErr);
			});
		} catch (err) {
			logger.warn("[CatalogWarmup] Dynamic import for IDB seeding failed:", err);
		}
	}

	// 3. Если устройство онлайн, планируем тихое фоновое обновление через requestIdleCallback без блокировки UI
	if (
		typeof window !== "undefined" &&
		typeof navigator !== "undefined" &&
		navigator.onLine
	) {
		activeWarmupController?.abort();
		const controller = new AbortController();
		activeWarmupController = controller;
		window.addEventListener("pagehide", () => controller.abort(), { once: true });
		refreshOnlineCatalogs(controller);
	}

	return {
		hydratedFromStorage,
		newlySeeded,
	};
}
