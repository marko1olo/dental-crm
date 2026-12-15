/**
 * persistentStorage.ts — Layer 2: Долговременное сохранение справочников (IndexedDB + localStorage fallback).
 *
 * Обеспечивает мгновенный доступ (0 мс seek time) к нормативным справочникам при старте клиники
 * даже на слабых машинах с медленным HDD 5400 RPM без блокировки основного потока.
 */

import type { CachedApiResponse } from "./types";
import { logger } from "../../utils/logger";
import { normalizeApiUrl } from "./cacheKeyAndTiming";
import {
	ensureOfflineStorageQuotaProtectionOnce,
	requestPersistentOfflineStorage,
} from "../../services/offline/storageQuotaGuard";
import {
	CATALOG_CACHE_STORE_NAME,
	LEGACY_CATALOG_DB_NAME,
	OFFLINE_DB_NAME,
	OFFLINE_DB_VERSION,
} from "../../services/offline/storage/constants";
import {
	isIndexedDbAvailable,
	openOfflineOutboxDb,
} from "../../services/offline/storage/idbDatabase";
import {
	parseJsonNonBlocking,
	safeLocalStorageGetItem,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../safeLocalStorage";

export const CATALOG_DB_NAME = OFFLINE_DB_NAME;
export const LEGACY_CATALOG_DB_NAME_ALIAS = LEGACY_CATALOG_DB_NAME;
export const CATALOG_DB_VERSION = OFFLINE_DB_VERSION;
export const CATALOG_STORE_NAME = CATALOG_CACHE_STORE_NAME;
export const LOCAL_STORAGE_CATALOG_PREFIX = "dente:catalog-cache:";

let storageChecksTriggered = false;

function isCachedApiResponseEntry<T>(value: unknown): value is CachedApiResponse<T> {
	if (typeof value !== "object" || value === null) return false;
	const url = Reflect.get(value, "url");
	const timestamp = Reflect.get(value, "timestamp");
	return typeof url === "string" && typeof timestamp === "number";
}

export async function openCatalogDb(): Promise<IDBDatabase | null> {
	if (!isIndexedDbAvailable()) {
		return null;
	}
	try {
		const db = await openOfflineOutboxDb();
		if (!storageChecksTriggered) {
			storageChecksTriggered = true;
			void requestPersistentOfflineStorage().catch((persistErr: unknown) => {
				logger.debug("[CatalogCache] navigator.storage.persist check skipped:", persistErr);
			});
			void ensureOfflineStorageQuotaProtectionOnce().catch((quotaErr: unknown) => {
				logger.debug("[CatalogCache] StorageQuotaGuard pre-check skipped:", quotaErr);
			});
		}
		return db;
	} catch (err: unknown) {
		logger.debug("[CatalogCache] Failed to open unified offline store:", err);
		return null;
	}
}

// Low-Spec 5400 RPM HDD Batch Write Buffer for Persistent Catalogs
const pendingCatalogBatch = new Map<string, CachedApiResponse<unknown>>();
let catalogBatchFlushTimer: ReturnType<typeof setTimeout> | null = null;
let isFlushingCatalogBatch = false;

export async function flushPendingCatalogWrites(): Promise<void> {
	if (catalogBatchFlushTimer) {
		clearTimeout(catalogBatchFlushTimer);
		catalogBatchFlushTimer = null;
	}
	if (isFlushingCatalogBatch || pendingCatalogBatch.size === 0) return;
	isFlushingCatalogBatch = true;

	const snapshot = new Map(pendingCatalogBatch);
	pendingCatalogBatch.clear();

	const db = await openCatalogDb();
	if (db && db.objectStoreNames.contains(CATALOG_STORE_NAME)) {
		try {
			await new Promise<void>((resolve, reject) => {
				const tx = db.transaction(CATALOG_STORE_NAME, "readwrite");
				const store = tx.objectStore(CATALOG_STORE_NAME);
				for (const [key, entry] of snapshot.entries()) {
					store.put({
						url: key,
						data: entry.data,
						status: entry.status,
						statusText: entry.statusText,
						headers: entry.headers,
						timestamp: entry.timestamp,
						ttlMs: entry.ttlMs,
					});
				}
				tx.oncomplete = () => resolve();
				tx.onerror = () => reject(tx.error);
				tx.onabort = () => reject(tx.error ?? new Error("Catalog transaction aborted"));
			});
			isFlushingCatalogBatch = false;
			return;
		} catch (err) {
			logger.debug("[CatalogCache] IDB batch flush failed, falling back to localStorage:", err);
		}
	}

	// Fallback to localStorage
	for (const [key, entry] of snapshot.entries()) {
		try {
			const serialized = JSON.stringify(entry);
			if (serialized.length < 80 * 1024) {
				safeLocalStorageSetItem(LOCAL_STORAGE_CATALOG_PREFIX + key, serialized);
			}
		} catch (err) {
			logger.debug(`[CatalogCache] localStorage fallback flush failed for ${key}:`, err);
		}
	}
	isFlushingCatalogBatch = false;
}

export async function saveCatalogToPersistentStorage<T>(
	url: string,
	entry: CachedApiResponse<T>,
): Promise<void> {
	const key = normalizeApiUrl(url);
	pendingCatalogBatch.set(key, entry as CachedApiResponse<unknown>);

	if (!catalogBatchFlushTimer) {
		if (typeof window !== "undefined" && "requestIdleCallback" in window) {
			window.requestIdleCallback(() => void flushPendingCatalogWrites(), { timeout: 100 });
		} else {
			catalogBatchFlushTimer = setTimeout(() => void flushPendingCatalogWrites(), 60);
		}
	}
}

export async function readCatalogFromPersistentStorage<T = unknown>(
	url: string,
): Promise<CachedApiResponse<T> | null> {
	const key = normalizeApiUrl(url);

	// 0. Check pending in-memory batch write buffer first (0 ms, zero disk I/O)
	const pending = pendingCatalogBatch.get(key) as CachedApiResponse<T> | undefined;
	if (pending) {
		if (pending.ttlMs === null || Date.now() <= pending.timestamp + pending.ttlMs) {
			return pending;
		}
	}

	// 1. Проверяем локальное хранилище
	const db = await openCatalogDb();
	if (db && db.objectStoreNames.contains(CATALOG_STORE_NAME)) {
		try {
			const record = await new Promise<CachedApiResponse<T> | null>((resolve) => {
				const tx = db.transaction(CATALOG_STORE_NAME, "readonly");
				const store = tx.objectStore(CATALOG_STORE_NAME);
				const req = store.get(key);
				req.onsuccess = () => {
					const rawRes: unknown = req.result;
					if (!isCachedApiResponseEntry<T>(rawRes)) {
						resolve(null);
						return;
					}
					// Проверка срока жизни (TTL)
					if (rawRes.ttlMs !== null && Date.now() > rawRes.timestamp + rawRes.ttlMs) {
						void deleteCatalogFromPersistentStorage(key);
						resolve(null);
						return;
					}
					resolve(rawRes);
				};
				req.onerror = () => resolve(null);
			});
			if (record) return record;
		} catch (err) {
			logger.debug("[CatalogCache] IDB read failed, falling back to localStorage:", err);
		}
	}

	// 2. Fallback в localStorage
	try {
		const raw = safeLocalStorageGetItem(LOCAL_STORAGE_CATALOG_PREFIX + key);
		if (raw) {
			const parsed: unknown = await parseJsonNonBlocking<CachedApiResponse<T>>(raw);
			if (
				isCachedApiResponseEntry<T>(parsed) &&
				(parsed.ttlMs === null || Date.now() <= parsed.timestamp + parsed.ttlMs)
			) {
				return parsed;
			}
			safeLocalStorageRemoveItem(LOCAL_STORAGE_CATALOG_PREFIX + key);
		}
	} catch (err) {
		logger.debug("[CatalogCache] localStorage catalog fallback parse failed:", err);
	}

	// 3. Fallback к clinicalCacheStorage (catalog_804n, catalog_icd10, catalog_templates)
	try {
		let catalogKey: "catalog_804n" | "catalog_icd10" | "catalog_templates" | null = null;
		if (key === "/api/clinical/804n" || key === "/api/clinical/nomenclature") {
			catalogKey = "catalog_804n";
		} else if (key === "/api/clinical/icd10" || key.startsWith("/api/icd10")) {
			catalogKey = "catalog_icd10";
		} else if (key === "/api/emr/templates" || key === "/api/templates") {
			catalogKey = "catalog_templates";
		}

		if (catalogKey) {
			const { getCachedStatutoryCatalog } = await import("../../services/storage/clinicalCacheStorage");
			const idbData = await getCachedStatutoryCatalog<T>(catalogKey);
			if (idbData && Array.isArray(idbData) && idbData.length > 0) {
				const entry: CachedApiResponse<T> = {
					data: idbData,
					status: 200,
					statusText: "OK",
					headers: { "content-type": "application/json; charset=utf-8" },
					url: key,
					timestamp: Date.now(),
					ttlMs: 24 * 60 * 60 * 1000,
				};
				void saveCatalogToPersistentStorage(key, entry);
				return entry;
			}
		}
	} catch (err) {
		logger.debug("[CatalogCache] clinicalCacheStorage fallback read failed:", err);
	}

	return null;
}

export async function deleteCatalogFromPersistentStorage(
	patternOrUrl?: string | RegExp,
): Promise<void> {
	// Clear from in-memory batch write buffer
	if (!patternOrUrl) {
		pendingCatalogBatch.clear();
	} else if (typeof patternOrUrl === "string") {
		for (const key of pendingCatalogBatch.keys()) {
			const unscoped = key.replace(/^\[scope:[^\]]+\]/, "");
			if (key === patternOrUrl || key.includes(patternOrUrl) || unscoped === patternOrUrl || unscoped.includes(patternOrUrl)) {
				pendingCatalogBatch.delete(key);
			}
		}
	} else {
		for (const key of pendingCatalogBatch.keys()) {
			const unscoped = key.replace(/^\[scope:[^\]]+\]/, "");
			if (patternOrUrl.test(key) || patternOrUrl.test(unscoped)) {
				pendingCatalogBatch.delete(key);
			}
		}
	}

	// Unified IDB store cleanup
	const db = await openCatalogDb();
	if (db && db.objectStoreNames.contains(CATALOG_STORE_NAME)) {
		try {
			await new Promise<void>((resolve) => {
				const tx = db.transaction(CATALOG_STORE_NAME, "readwrite");
				const store = tx.objectStore(CATALOG_STORE_NAME);
				if (!patternOrUrl) {
					const req = store.clear();
					req.onsuccess = () => resolve();
					req.onerror = () => resolve();
					return;
				}
				const req = store.openCursor();
				req.onsuccess = () => {
					const cursor = req.result;
					if (cursor) {
						const key = String(cursor.key);
						const unscoped = key.replace(/^\[scope:[^\]]+\]/, "");
						let shouldDelete = false;
						if (typeof patternOrUrl === "string") {
							shouldDelete = key === patternOrUrl || key.includes(patternOrUrl) || unscoped === patternOrUrl || unscoped.includes(patternOrUrl);
						} else {
							shouldDelete = patternOrUrl.test(key) || patternOrUrl.test(unscoped);
						}
						if (shouldDelete) {
							cursor.delete();
						}
						cursor.continue();
					} else {
						resolve();
					}
				};
				req.onerror = () => resolve();
			});
		} catch (err) {
			logger.debug("[CatalogCache] Failed to delete entries from IDB:", err);
		}
	}

	// localStorage fallback
	if (typeof window !== "undefined" && window.localStorage) {
		try {
			if (!patternOrUrl) {
				for (let i = window.localStorage.length - 1; i >= 0; i--) {
					const k = window.localStorage.key(i);
					if (k && k.startsWith(LOCAL_STORAGE_CATALOG_PREFIX)) {
						safeLocalStorageRemoveItem(k);
					}
				}
			} else {
				for (let i = window.localStorage.length - 1; i >= 0; i--) {
					const k = window.localStorage.key(i);
					if (k && k.startsWith(LOCAL_STORAGE_CATALOG_PREFIX)) {
						const subKey = k.slice(LOCAL_STORAGE_CATALOG_PREFIX.length);
						const unscoped = subKey.replace(/^\[scope:[^\]]+\]/, "");
						const matches =
							typeof patternOrUrl === "string"
								? subKey === patternOrUrl || subKey.includes(patternOrUrl) || unscoped === patternOrUrl || unscoped.includes(patternOrUrl)
								: patternOrUrl.test(subKey) || patternOrUrl.test(unscoped);
						if (matches) {
							safeLocalStorageRemoveItem(k);
						}
					}
				}
			}
		} catch (err) {
			logger.debug("[CatalogCache] Failed to clear catalog keys from localStorage:", err);
		}
	}
}
