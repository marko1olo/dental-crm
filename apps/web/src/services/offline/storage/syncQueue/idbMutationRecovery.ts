import { logger } from "../../../../utils/logger";
import { MUTATIONS_STORE_NAME } from "../constants";
import { inMemoryMutationsMap } from "../idbMemory";
import { getLocalStorageMutations, saveLocalStorageMutations } from "../idbLocalStorageFallback";
import { withIdbTransactionRetry } from "../idbDatabase";
import type { OfflineMutation } from "./types";

export async function recoverStaleSyncingMutations(staleTimeoutMs = 60000): Promise<number> {
	let recoveredCount = 0;
	const now = Date.now();

	for (const m of inMemoryMutationsMap.values()) {
		if (m.status === "syncing" && (now - (m.timestampMs || 0) > staleTimeoutMs)) {
			m.status = "pending";
			recoveredCount++;
		}
	}

	try {
		await withIdbTransactionRetry(async (db) => new Promise<void>((resolve, reject) => {
			const tx = db.transaction(MUTATIONS_STORE_NAME, "readwrite");
			const store = tx.objectStore(MUTATIONS_STORE_NAME);
			const canUseStatusIndex =
				typeof store.index === "function" &&
				Boolean(store.indexNames) &&
				(typeof store.indexNames.contains === "function"
					? store.indexNames.contains("status")
					: Array.from(store.indexNames).includes("status")) &&
				typeof IDBKeyRange !== "undefined" &&
				typeof IDBKeyRange.only === "function";

			const isRecoverableMutation = (mut: unknown): mut is OfflineMutation =>
				typeof mut === "object" &&
				mut !== null &&
				"mutationId" in mut &&
				typeof mut.mutationId === "string" &&
				"status" in mut &&
				typeof mut.status === "string" &&
				"timestampMs" in mut &&
				typeof mut.timestampMs === "number";

			const maybeRecover = (mut: unknown, updateFn: (updated: OfflineMutation) => void) => {
				if (!isRecoverableMutation(mut)) return;
				if (mut.status === "syncing" && (now - (mut.timestampMs || 0) > staleTimeoutMs)) {
					mut.status = "pending";
					updateFn(mut);
					recoveredCount++;
				}
			};

			if (canUseStatusIndex) {
				const statusIdx = store.index("status");
				if (typeof statusIdx.openCursor === "function") {
					const req = statusIdx.openCursor(IDBKeyRange.only("syncing"));
					req.onsuccess = () => {
						const cursor = req.result;
						if (!cursor) return;
						maybeRecover(cursor.value, (updated) => {
							if (typeof cursor.update === "function") cursor.update(updated);
							else store.put(updated);
						});
						cursor.continue();
					};
					req.onerror = () => reject(req.error ?? new Error("Failed to scan stale syncing mutations"));
				} else {
					const req = statusIdx.getAll(IDBKeyRange.only("syncing"));
					req.onsuccess = () => {
						const all = Array.isArray(req.result) ? req.result : [];
						for (const mut of all) {
							maybeRecover(mut, (updated) => store.put(updated));
						}
					};
					req.onerror = () => reject(req.error ?? new Error("Failed to read stale syncing mutations"));
				}
			} else {
				const req = store.getAll();
				req.onsuccess = () => {
					const all = Array.isArray(req.result) ? req.result : [];
					for (const mut of all) {
						maybeRecover(mut, (updated) => store.put(updated));
					}
				};
				req.onerror = () => reject(req.error ?? new Error("Failed to read stale mutations"));
			}
			tx.oncomplete = () => resolve();
			tx.onerror = () => reject(tx.error ?? new Error("Failed to persist recovered mutations"));
			tx.onabort = () => reject(tx.error ?? new Error("Recover stale mutations transaction aborted"));
		}));
	} catch (err: unknown) {
		logger.debug("[OfflineStorage] recoverStaleSyncingMutations IDB fell back to localStorage:", err);
		const list = getLocalStorageMutations();
		let changed = false;
		for (const m of list) {
			if (m.status === "syncing" && (now - (m.timestampMs || 0) > staleTimeoutMs)) {
				m.status = "pending";
				recoveredCount++;
				changed = true;
			}
		}
		if (changed) saveLocalStorageMutations(list);
	}

	if (recoveredCount > 0) {
		logger.info(`[OfflineStorage] Recovered ${recoveredCount} stale "syncing" mutations back to "pending"`);
	}
	return recoveredCount;
}
