import { logger } from "../../../utils/logger";
import { getOptimizedTiming } from "../../../utils/lowSpecHddOptimizer";
import {
	isIndexedDbAvailable,
	openOfflineOutboxDb,
	withIdbTransactionRetry,
} from "./idbDatabase";
import { saveToLocalStorageSafe } from "./idbLocalStorageFallback";

interface PendingStoreWrite {
	storeName: string;
	key: IDBValidKey;
	record: unknown;
	localStorageKey?: string;
	serializedValue?: string;
}

const pendingBatchedStoreWrites = new Map<string, Map<IDBValidKey, PendingStoreWrite>>();
let batchedStoreTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
let batchedStoreIdleHandle: number | null = null;
let isFlushingBatchedStores = false;

function cancelPendingBatchFlushTimer(): void {
	if (batchedStoreIdleHandle !== null) {
		if (typeof window !== "undefined" && typeof window.cancelIdleCallback === "function") {
			try {
				window.cancelIdleCallback(batchedStoreIdleHandle);
			} catch (err) {
				logger.debug("[idbBatchBuffer] cancelIdleCallback failed", err);
			}
		}
		batchedStoreIdleHandle = null;
	}
	if (batchedStoreTimeoutTimer !== null) {
		clearTimeout(batchedStoreTimeoutTimer);
		batchedStoreTimeoutTimer = null;
	}
}

export function resetBatchedStoreWrites(): void {
	pendingBatchedStoreWrites.clear();
	cancelPendingBatchFlushTimer();
}

export function queueBatchedStorePut(params: {
	storeName: string;
	key: IDBValidKey;
	record: unknown;
	localStorageKey?: string;
	serializedValue?: string;
}): void {
	let storeMap = pendingBatchedStoreWrites.get(params.storeName);
	if (!storeMap) {
		storeMap = new Map();
		pendingBatchedStoreWrites.set(params.storeName, storeMap);
	}
	storeMap.set(params.key, params);

	if (batchedStoreIdleHandle === null && batchedStoreTimeoutTimer === null) {
		const timing = getOptimizedTiming();
		const delayMs = timing.batchFlushDelayMs;
		const idleTimeout = Math.max(120, Math.min(2000, delayMs));

		if (typeof window !== "undefined" && "requestIdleCallback" in window) {
			batchedStoreIdleHandle = window.requestIdleCallback(() => {
				batchedStoreIdleHandle = null;
				void flushBatchedStoreWrites();
			}, { timeout: idleTimeout });
		} else {
			const fallbackTimeout = Math.max(80, Math.round(delayMs / 2));
			batchedStoreTimeoutTimer = setTimeout(() => {
				batchedStoreTimeoutTimer = null;
				void flushBatchedStoreWrites();
			}, fallbackTimeout);
			if (
				typeof batchedStoreTimeoutTimer === "object" &&
				batchedStoreTimeoutTimer !== null &&
				"unref" in batchedStoreTimeoutTimer &&
				typeof batchedStoreTimeoutTimer.unref === "function"
			) {
				batchedStoreTimeoutTimer.unref();
			}
		}
	}
}

export function cancelBatchedStorePut(storeName: string, key: IDBValidKey): void {
	const storeMap = pendingBatchedStoreWrites.get(storeName);
	if (storeMap) {
		storeMap.delete(key);
		if (storeMap.size === 0) {
			pendingBatchedStoreWrites.delete(storeName);
		}
	}
}

export function getPendingBatchedStoreWritesCount(): number {
	let count = 0;
	for (const map of pendingBatchedStoreWrites.values()) {
		count += map.size;
	}
	return count;
}

export async function flushBatchedStoreWrites(): Promise<void> {
	cancelPendingBatchFlushTimer();
	if (isFlushingBatchedStores || pendingBatchedStoreWrites.size === 0) return;
	isFlushingBatchedStores = true;

	const snapshot = new Map(pendingBatchedStoreWrites);
	pendingBatchedStoreWrites.clear();

	try {
		if (isIndexedDbAvailable()) {
			const db = await openOfflineOutboxDb();
			for (const [storeName, itemsMap] of snapshot.entries()) {
				if (!db.objectStoreNames.contains(storeName) || itemsMap.size === 0) continue;
				try {
					await withIdbTransactionRetry(async (activeDb) => {
						return new Promise<void>((resolve, reject) => {
							const tx = activeDb.transaction(storeName, "readwrite");
							const store = tx.objectStore(storeName);
							for (const item of itemsMap.values()) {
								store.put(item.record);
							}
							tx.oncomplete = () => resolve();
							tx.onerror = () => reject(tx.error);
							tx.onabort = () => reject(tx.error ?? new Error("Transaction aborted"));
						});
					});
				} catch (err) {
					logger.warn(`[OfflineStorage] Batched store write failed for ${storeName}, falling back to localStorage`, err);
					for (const item of itemsMap.values()) {
						if (item.localStorageKey && item.serializedValue) {
							saveToLocalStorageSafe(item.localStorageKey, item.serializedValue);
						}
					}
				}
				// Cooperative yielding on low-spec CPUs between object store batches
				await yieldToMainThread();
			}
		} else {
			// IndexedDB not available, write directly to localStorage
			for (const itemsMap of snapshot.values()) {
				for (const item of itemsMap.values()) {
					if (item.localStorageKey && item.serializedValue) {
						saveToLocalStorageSafe(item.localStorageKey, item.serializedValue);
					}
				}
			}
		}
	} catch (err) {
		logger.warn("[OfflineStorage] Error in flushBatchedStoreWrites:", err);
	} finally {
		isFlushingBatchedStores = false;
	}
}

export function flushBatchedStoreWritesSyncToLocalStorage(): void {
	cancelPendingBatchFlushTimer();
	if (pendingBatchedStoreWrites.size === 0) return;
	for (const itemsMap of pendingBatchedStoreWrites.values()) {
		for (const item of itemsMap.values()) {
			if (item.localStorageKey && item.serializedValue) {
				saveToLocalStorageSafe(item.localStorageKey, item.serializedValue);
			}
		}
	}
	pendingBatchedStoreWrites.clear();
}

/**
 * Yield to main thread to prevent UI micro-stutters and main thread blocking on Celeron CPUs.
 */
export function yieldToMainThread(): Promise<void> {
	if (typeof window !== "undefined" && "requestIdleCallback" in window) {
		return new Promise((resolve) => {
			window.requestIdleCallback(() => resolve(), { timeout: 16 });
		});
	}
	return new Promise((resolve) => {
		setTimeout(resolve, 0);
	});
}
