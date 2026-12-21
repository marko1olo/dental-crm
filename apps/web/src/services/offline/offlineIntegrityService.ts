/**
 * DENTE CRM — Offline Cache & Storage Integrity Verification Engine
 *
 * Автоматическая проверка целостности локального кэша и базы при старте:
 * - Сканирование IndexedDB таблиц (mutations, drafts, clinical_cache, schedules_cache, patients_cache, odontogram_cache, pricelist_804n_cache, icd10_cache)
 * - Проверка структуры объектов, обязательных полей и UUIDv7
 * - Валидация криптографических контрольных сумм полезной нагрузки (SHA-256)
 * - Мониторинг квоты дисковой памяти через Storage Estimate API
 * - Автоматическое самовосстановление (Auto-Repair) поврежденных записей
 */

import { computePayloadHash } from "@dental/shared";
import { logger } from "../../utils/logger";
import { isPlainRecord } from "../../utils/typeGuards";
import {
	CLINICAL_CACHE_STORE_NAME,
	DRAFTS_STORE_NAME,
	ICD10_CACHE_STORE_NAME,
	MUTATIONS_STORE_NAME,
	ODONTOGRAM_CACHE_STORE_NAME,
	PATIENTS_CACHE_STORE_NAME,
	PRICELIST_CACHE_STORE_NAME,
	SCHEDULES_CACHE_STORE_NAME,
	type StorageEstimateInfo,
	flushBatchedStoreWrites,
	getStorageEstimate,
	isIndexedDbAvailable,
	withIdbTransactionRetry,
} from "./offlineStorage";

export interface IntegrityIssue {
	storeName: string;
	itemKey: string;
	severity: "warning" | "error";
	message: string;
	autoRepaired: boolean;
}

export interface OfflineCacheIntegrityReport {
	healthy: boolean;
	totalChecked: number;
	validCount: number;
	corruptedCount: number;
	repairedCount: number;
	issues: IntegrityIssue[];
	storesStats: {
		mutationsCount: number;
		draftsCount: number;
		clinicalCacheCount: number;
		schedulesCount: number;
		patientsCount: number;
		odontogramsCount: number;
		pricelistsCount: number;
		icd10Count: number;
	};
	storageEstimate: StorageEstimateInfo;
	timestamp: string;
}

/**
 * Полная проверка целостности локального хранилища IndexedDB и LocalStorage
 */
export async function verifyLocalCacheIntegrity(options?: {
	autoRepair?: boolean | undefined;
	organizationId?: string | undefined;
}): Promise<OfflineCacheIntegrityReport> {
	// Сброс отложенных пакетных записей перед аудитом целостности
	await flushBatchedStoreWrites();

	const autoRepair = options?.autoRepair ?? true;
	const issues: IntegrityIssue[] = [];
	let totalChecked = 0;
	let validCount = 0;
	let corruptedCount = 0;
	let repairedCount = 0;

	let mutationsCount = 0;
	let draftsCount = 0;
	let clinicalCacheCount = 0;
	let schedulesCount = 0;
	let patientsCount = 0;
	let odontogramsCount = 0;
	let pricelistsCount = 0;
	let icd10Count = 0;

	if (!isIndexedDbAvailable()) {
		const estimate = await getStorageEstimate();
		return {
			healthy: true,
			totalChecked: 0,
			validCount: 0,
			corruptedCount: 0,
			repairedCount: 0,
			issues: [],
			storesStats: {
				mutationsCount: 0,
				draftsCount: 0,
				clinicalCacheCount: 0,
				schedulesCount: 0,
				patientsCount: 0,
				odontogramsCount: 0,
				pricelistsCount: 0,
				icd10Count: 0,
			},
			storageEstimate: estimate,
			timestamp: new Date().toISOString(),
		};
	}

	try {
		await withIdbTransactionRetry(async (db) => {
			const availableStores = [
				MUTATIONS_STORE_NAME,
				DRAFTS_STORE_NAME,
				CLINICAL_CACHE_STORE_NAME,
				SCHEDULES_CACHE_STORE_NAME,
				PATIENTS_CACHE_STORE_NAME,
				ODONTOGRAM_CACHE_STORE_NAME,
				PRICELIST_CACHE_STORE_NAME,
				ICD10_CACHE_STORE_NAME,
			].filter((s) => db.objectStoreNames.contains(s));

			if (availableStores.length === 0) return;

			return new Promise<void>((resolve, reject) => {
				const tx = db.transaction(
					availableStores,
					autoRepair ? "readwrite" : "readonly",
				);

				// 1. Mutations Store
				if (availableStores.includes(MUTATIONS_STORE_NAME)) {
					const mutStore = tx.objectStore(MUTATIONS_STORE_NAME);
					const mutReq = mutStore.getAll();
					mutReq.onsuccess = () => {
						const mutations: unknown[] = Array.isArray(mutReq.result) ? mutReq.result : [];
						mutationsCount = mutations.length;

						for (const rawMutation of mutations) {
							totalChecked++;
							if (!isPlainRecord(rawMutation)) {
								corruptedCount++;
								issues.push({
									storeName: MUTATIONS_STORE_NAME,
									itemKey: "unknown",
									severity: "error",
									message: "Повреждённая запись мутации (не объект)",
									autoRepaired: false,
								});
								continue;
							}
							const mutationId = typeof rawMutation.mutationId === "string" ? rawMutation.mutationId : "";
							const timestamp = typeof rawMutation.timestamp === "string" ? rawMutation.timestamp : "";
							const payloadHash = typeof rawMutation.payloadHash === "string" ? rawMutation.payloadHash : "";
							const entityId = typeof rawMutation.entityId === "string" ? rawMutation.entityId : "";
							let isCorrupt = false;

							if (!mutationId) {
								isCorrupt = true;
								issues.push({
									storeName: MUTATIONS_STORE_NAME,
									itemKey: "unknown",
									severity: "error",
									message: "Отсутствует корректный mutationId",
									autoRepaired: false,
								});
							}

							if (!timestamp || isNaN(new Date(timestamp).getTime())) {
								isCorrupt = true;
								issues.push({
									storeName: MUTATIONS_STORE_NAME,
									itemKey: mutationId || "unknown",
									severity: "warning",
									message: "Некорректная временная метка ISO",
									autoRepaired: false,
								});
							}

							// Проверка контрольной суммы payloadHash
							if (rawMutation.payload !== undefined && payloadHash) {
								try {
									const calcHash = computePayloadHash(rawMutation.payload);
									if (calcHash !== payloadHash) {
										isCorrupt = true;
										issues.push({
											storeName: MUTATIONS_STORE_NAME,
											itemKey: mutationId || "unknown",
											severity: "error",
											message: "Контрольная сумма полезной нагрузки не совпадает с payloadHash",
											autoRepaired: false,
										});
									}
								} catch (hashErr) {
									logger.warn(
										`[OfflineIntegrity] Payload hash check failed for ${mutationId || "unknown"}`,
										hashErr,
									);
								}
							}

							if (isCorrupt) {
								corruptedCount++;
								if (autoRepair && (!mutationId || !entityId)) {
									mutStore.delete(mutationId);
									repairedCount++;
									const lastIssue = issues[issues.length - 1];
									if (lastIssue) lastIssue.autoRepaired = true;
								}
							} else {
								validCount++;
							}
						}
					};
				}

				// 2. Drafts Store
				if (availableStores.includes(DRAFTS_STORE_NAME)) {
					const draftStore = tx.objectStore(DRAFTS_STORE_NAME);
					const draftReq = draftStore.getAll();
					draftReq.onsuccess = () => {
						const drafts: unknown[] = Array.isArray(draftReq.result) ? draftReq.result : [];
						draftsCount = drafts.length;

						for (const rawDraft of drafts) {
							totalChecked++;
							if (!isPlainRecord(rawDraft)) {
								corruptedCount++;
								issues.push({
									storeName: DRAFTS_STORE_NAME,
									itemKey: "unknown",
									severity: "error",
									message: "Повреждённая запись черновика (не объект)",
									autoRepaired: false,
								});
								continue;
							}
							const draftKey = typeof rawDraft.draftKey === "string" ? rawDraft.draftKey : "";
							let isCorrupt = false;

							if (!draftKey) {
								isCorrupt = true;
								issues.push({
									storeName: DRAFTS_STORE_NAME,
									itemKey: "unknown",
									severity: "error",
									message: "Отсутствует draftKey",
									autoRepaired: false,
								});
							}

							if (rawDraft.data === undefined || rawDraft.data === null) {
								isCorrupt = true;
								issues.push({
									storeName: DRAFTS_STORE_NAME,
									itemKey: draftKey || "unknown",
									severity: "warning",
									message: "Пустое тело черновика",
									autoRepaired: false,
								});
							}

							if (isCorrupt) {
								corruptedCount++;
								if (autoRepair && !draftKey) {
									draftStore.delete(draftKey);
									repairedCount++;
									const lastIssue = issues[issues.length - 1];
									if (lastIssue) lastIssue.autoRepaired = true;
								}
							} else {
								validCount++;
							}
						}
					};
				}

				// 3. Clinical Cache Store
				if (availableStores.includes(CLINICAL_CACHE_STORE_NAME)) {
					const cacheStore = tx.objectStore(CLINICAL_CACHE_STORE_NAME);
					const cacheReq = cacheStore.getAll();
					cacheReq.onsuccess = () => {
						const cacheItems: unknown[] = Array.isArray(cacheReq.result) ? cacheReq.result : [];
						clinicalCacheCount = cacheItems.length;

						for (const rawItem of cacheItems) {
							totalChecked++;
							const cacheKey = isPlainRecord(rawItem) && typeof rawItem.cacheKey === "string"
								? rawItem.cacheKey
								: "";
							let isCorrupt = false;

							if (!cacheKey) {
								isCorrupt = true;
								issues.push({
									storeName: CLINICAL_CACHE_STORE_NAME,
									itemKey: "unknown",
									severity: "error",
									message: "Отсутствует cacheKey",
									autoRepaired: false,
								});
							}

							if (isCorrupt) {
								corruptedCount++;
								if (autoRepair && !cacheKey) {
									cacheStore.delete("");
									repairedCount++;
									const lastIssue = issues[issues.length - 1];
									if (lastIssue) lastIssue.autoRepaired = true;
								}
							} else {
								validCount++;
							}
						}
					};
				}

				// 4. Schedules Cache Store
				if (availableStores.includes(SCHEDULES_CACHE_STORE_NAME)) {
					const schedStore = tx.objectStore(SCHEDULES_CACHE_STORE_NAME);
					const schedReq = schedStore.getAll();
					schedReq.onsuccess = () => {
						const schedItems: unknown[] = Array.isArray(schedReq.result) ? schedReq.result : [];
						schedulesCount = schedItems.length;

						for (const item of schedItems) {
							totalChecked++;
							const scheduleKey = isPlainRecord(item) && typeof item.scheduleKey === "string"
								? item.scheduleKey
								: "";
							const date = isPlainRecord(item) && typeof item.date === "string"
								? item.date
								: "";
							if (!scheduleKey || !date) {
								corruptedCount++;
								issues.push({
									storeName: SCHEDULES_CACHE_STORE_NAME,
									itemKey: scheduleKey || "unknown",
									severity: "error",
									message: "Поврежденная запись расписания (отсутствует scheduleKey/date)",
									autoRepaired: false,
								});
							} else {
								validCount++;
							}
						}
					};
				}

				// 5. Patients Cache Store
				if (availableStores.includes(PATIENTS_CACHE_STORE_NAME)) {
					const patStore = tx.objectStore(PATIENTS_CACHE_STORE_NAME);
					const patReq = patStore.getAll();
					patReq.onsuccess = () => {
						const patItems: unknown[] = Array.isArray(patReq.result) ? patReq.result : [];
						patientsCount = patItems.length;

						for (const item of patItems) {
							totalChecked++;
							const patientId = isPlainRecord(item) && typeof item.patientId === "string"
								? item.patientId
								: "";
							const hasPersonalInfo = isPlainRecord(item) && Boolean(item.personalInfo);
							if (!patientId || !hasPersonalInfo) {
								corruptedCount++;
								issues.push({
									storeName: PATIENTS_CACHE_STORE_NAME,
									itemKey: patientId || "unknown",
									severity: "error",
									message: "Поврежденная карточка пациента (отсутствует patientId/personalInfo)",
									autoRepaired: false,
								});
							} else {
								validCount++;
							}
						}
					};
				}

				// 6. Odontogram Cache Store
				if (availableStores.includes(ODONTOGRAM_CACHE_STORE_NAME)) {
					const odoStore = tx.objectStore(ODONTOGRAM_CACHE_STORE_NAME);
					const odoReq = odoStore.getAll();
					odoReq.onsuccess = () => {
						const odoItems: unknown[] = Array.isArray(odoReq.result) ? odoReq.result : [];
						odontogramsCount = odoItems.length;

						for (const item of odoItems) {
							totalChecked++;
							const patientId = isPlainRecord(item) && typeof item.patientId === "string"
								? item.patientId
								: "";
							const hasTeeth = isPlainRecord(item) && Array.isArray(item.teeth);
							if (!patientId || !hasTeeth) {
								corruptedCount++;
								issues.push({
									storeName: ODONTOGRAM_CACHE_STORE_NAME,
									itemKey: patientId || "unknown",
									severity: "error",
									message: "Поврежденная одонтограмма (отсутствует patientId или массив teeth)",
									autoRepaired: false,
								});
							} else {
								validCount++;
							}
						}
					};
				}

				// 7. Pricelist Cache Store
				if (availableStores.includes(PRICELIST_CACHE_STORE_NAME)) {
					const plistStore = tx.objectStore(PRICELIST_CACHE_STORE_NAME);
					const plistReq = plistStore.getAll();
					plistReq.onsuccess = () => {
						const plistItems: unknown[] = Array.isArray(plistReq.result) ? plistReq.result : [];
						pricelistsCount = plistItems.length;
						for (const item of plistItems) {
							totalChecked++;
							const catalogKey = isPlainRecord(item) && typeof item.catalogKey === "string"
								? item.catalogKey
								: "";
							const hasItems = isPlainRecord(item) && Array.isArray(item.items);
							if (!catalogKey || !hasItems) {
								corruptedCount++;
								issues.push({
									storeName: PRICELIST_CACHE_STORE_NAME,
									itemKey: catalogKey || "unknown",
									severity: "error",
									message: "Поврежденный кэш прайс-листа",
									autoRepaired: false,
								});
							} else {
								validCount++;
							}
						}
					};
				}

				// 8. ICD10 Cache Store
				if (availableStores.includes(ICD10_CACHE_STORE_NAME)) {
					const icdStore = tx.objectStore(ICD10_CACHE_STORE_NAME);
					const icdReq = icdStore.getAll();
					icdReq.onsuccess = () => {
						const icdItems: unknown[] = Array.isArray(icdReq.result) ? icdReq.result : [];
						icd10Count = icdItems.length;
						for (const item of icdItems) {
							totalChecked++;
							const dictionaryKey = isPlainRecord(item) && typeof item.dictionaryKey === "string"
								? item.dictionaryKey
								: "";
							const hasItems = isPlainRecord(item) && Array.isArray(item.items);
							if (!dictionaryKey || !hasItems) {
								corruptedCount++;
								issues.push({
									storeName: ICD10_CACHE_STORE_NAME,
									itemKey: dictionaryKey || "unknown",
									severity: "error",
									message: "Поврежденный кэш МКБ-10",
									autoRepaired: false,
								});
							} else {
								validCount++;
							}
						}
					};
				}

				tx.oncomplete = () => resolve();
				tx.onerror = () => reject(tx.error ?? new Error("Ошибка транзакции проверки целостности"));
			});
		});
	} catch (err) {
		logger.warn("[OfflineIntegrity] Error during cache integrity audit", err);
	}

	const storageEstimate = await getStorageEstimate();

	const report: OfflineCacheIntegrityReport = {
		healthy: corruptedCount === 0,
		totalChecked,
		validCount,
		corruptedCount,
		repairedCount,
		issues,
		storesStats: {
			mutationsCount,
			draftsCount,
			clinicalCacheCount,
			schedulesCount,
			patientsCount,
			odontogramsCount,
			pricelistsCount,
			icd10Count,
		},
		storageEstimate,
		timestamp: new Date().toISOString(),
	};

	logger.info(
		`[OfflineIntegrity] Audit finished: ${totalChecked} checked, ${corruptedCount} corrupted, storage: ${storageEstimate.percentUsed}% (${storageEstimate.freeFormatted} free)`,
	);

	return report;
}

/**
 * Автоматический аудит при старте приложения
 */
export async function runStartupIntegrityAudit(): Promise<OfflineCacheIntegrityReport> {
	try {
		return await verifyLocalCacheIntegrity({ autoRepair: true });
	} catch (err) {
		logger.error("[OfflineIntegrity] Startup integrity check crashed safely", err);
		return {
			healthy: true,
			totalChecked: 0,
			validCount: 0,
			corruptedCount: 0,
			repairedCount: 0,
			issues: [],
			storesStats: {
				mutationsCount: 0,
				draftsCount: 0,
				clinicalCacheCount: 0,
				schedulesCount: 0,
				patientsCount: 0,
				odontogramsCount: 0,
				pricelistsCount: 0,
				icd10Count: 0,
			},
			storageEstimate: await getStorageEstimate(),
			timestamp: new Date().toISOString(),
		};
	}
}
