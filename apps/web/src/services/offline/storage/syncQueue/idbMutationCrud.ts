import {
	computePayloadHash,
	createCompositeIdempotencyKey,
} from "@dental/shared/sync/hashing";
import {
	isTempOfflineId,
	rewriteTempIdsDeep,
} from "@dental/shared/sync/tempIdResolver";
import { logger } from "../../../../utils/logger";
import { MUTATIONS_STORE_NAME } from "../constants";
import { inMemoryMutationsMap } from "../idbMemory";
import { getLocalStorageMutations, saveLocalStorageMutations } from "../idbLocalStorageFallback";
import { withIdbTransactionRetry } from "../idbDatabase";
import { recoverStaleSyncingMutations } from "./idbMutationRecovery";
import type { MutationEntityType, MutationStatus, OfflineMutation } from "./types";

export async function getPendingOfflineMutations(filter?: {
	entityType?: MutationEntityType | undefined; organizationId?: string | undefined;
}): Promise<OfflineMutation[]> {
	try {
		await recoverStaleSyncingMutations(60000);
		const mutations = await withIdbTransactionRetry(async (db) => new Promise<OfflineMutation[]>((res, rej) => {
			const req = db.transaction(MUTATIONS_STORE_NAME, "readonly").objectStore(MUTATIONS_STORE_NAME).getAll();
			req.onsuccess = () => res(Array.isArray(req.result) ? req.result : []);
			req.onerror = () => rej(req.error ?? new Error("Failed to read mutations from IDB"));
		}));
		return filterMutations(mutations, filter);
	} catch (err) {
		logger.warn("[OfflineStorage] IDB getPending failed, using LocalStorage fallback", err);
		const list = getLocalStorageMutations();
		const mapItems = Array.from(inMemoryMutationsMap.values());
		const combined = list.length > 0 ? [...list, ...mapItems.filter((m) => !list.some((l) => l.mutationId === m.mutationId))] : mapItems;
		return filterMutations(combined, filter);
	}
}

function filterMutations(list: OfflineMutation[], filter?: { entityType?: MutationEntityType | undefined; organizationId?: string | undefined }): OfflineMutation[] {
	return list.filter((m) => {
		if (m.status !== "pending" && m.status !== "failed") return false;
		if (filter?.entityType && m.entityType !== filter.entityType) return false;
		if (filter?.organizationId && m.organizationId && m.organizationId !== filter.organizationId) return false;
		return true;
	}).sort((a, b) => a.timestampMs - b.timestampMs);
}

export async function listQuarantinedOfflineMutations(filter?: {
	entityType?: MutationEntityType | undefined;
	organizationId?: string | undefined;
}): Promise<OfflineMutation[]> {
	let all: OfflineMutation[] = [];
	try {
		all = await withIdbTransactionRetry(async (db) => new Promise<OfflineMutation[]>((res, rej) => {
			const req = db.transaction(MUTATIONS_STORE_NAME, "readonly").objectStore(MUTATIONS_STORE_NAME).getAll();
			req.onsuccess = () => res(Array.isArray(req.result) ? req.result : []);
			req.onerror = () => rej(req.error ?? new Error("Failed to read quarantined mutations from IDB"));
		}));
	} catch (err) {
		logger.warn("[OfflineStorage] IDB listQuarantined failed, using LocalStorage fallback", err);
		const list = getLocalStorageMutations();
		const mapItems = Array.from(inMemoryMutationsMap.values());
		all = list.length > 0 ? [...list, ...mapItems.filter((m) => !list.some((l) => l.mutationId === m.mutationId))] : mapItems;
	}
	return all
		.filter((m) => {
			if (m.status !== "quarantined") return false;
			if (filter?.entityType && m.entityType !== filter.entityType) return false;
			if (filter?.organizationId && m.organizationId && m.organizationId !== filter.organizationId) return false;
			return true;
		})
		.sort((a, b) => a.timestampMs - b.timestampMs);
}

export async function getOfflineMutationById(id: string): Promise<OfflineMutation | null> {
	try {
		return await withIdbTransactionRetry(async (db) => new Promise<OfflineMutation | null>((res, rej) => {
			const req = db.transaction(MUTATIONS_STORE_NAME, "readonly").objectStore(MUTATIONS_STORE_NAME).get(id);
			req.onsuccess = () => res(req.result ?? null);
			req.onerror = () => rej(req.error ?? new Error("Failed to get mutation"));
		}));
	} catch (err: unknown) {
		logger.debug(`[OfflineStorage] getOfflineMutationById IDB read fell back to localStorage (${id}):`, err);
		return getLocalStorageMutations().find((m) => m.mutationId === id) ?? null;
	}
}

function applyMutationStatusFields(
	item: OfflineMutation,
	status: MutationStatus,
	error?: string,
	blockMeta?: {
		blockedByMutationId?: string | undefined;
		blockedByTempId?: string | undefined;
	},
): void {
	item.status = status;
	if (status === "failed") {
		item.retryCount = (item.retryCount || 0) + 1;
		item.lastError = error || "Неизвестная ошибка синхронизации";
	} else if (status === "quarantined") {
		item.lastError = error || "Операция отложена для проверки";
		if (blockMeta?.blockedByMutationId !== undefined) {
			item.blockedByMutationId = blockMeta.blockedByMutationId;
		}
		if (blockMeta?.blockedByTempId !== undefined) {
			item.blockedByTempId = blockMeta.blockedByTempId;
		}
	} else if (status === "synced") {
		item.lastError = undefined;
		item.blockedByMutationId = undefined;
		item.blockedByTempId = undefined;
	}
}

export async function updateOfflineMutationStatus(
	mutationId: string,
	status: MutationStatus,
	error?: string,
): Promise<void> {
	const memMut = inMemoryMutationsMap.get(mutationId);
	if (memMut) {
		applyMutationStatusFields(memMut, status, error);
	}
	try {
		await withIdbTransactionRetry(async (db) => new Promise<void>((res, rej) => {
			const tx = db.transaction(MUTATIONS_STORE_NAME, "readwrite");
			const store = tx.objectStore(MUTATIONS_STORE_NAME);
			const req = store.get(mutationId);
			req.onsuccess = () => {
				const item = req.result as OfflineMutation | undefined;
				if (!item) { res(); return; }
				applyMutationStatusFields(item, status, error);
				const putReq = store.put(item);
				putReq.onsuccess = () => res();
				putReq.onerror = () => rej(putReq.error);
			};
			req.onerror = () => rej(req.error);
		}));
	} catch (idbErr: unknown) {
		logger.debug("[OfflineStorage] IDB updateOfflineMutationStatus fell back to localStorage:", idbErr);
		const list = getLocalStorageMutations();
		const item = list.find((m) => m.mutationId === mutationId);
		if (item) {
			applyMutationStatusFields(item, status, error);
			saveLocalStorageMutations(list);
		}
	}
}

export interface QuarantineMutationDirective {
	readonly mutationId: string;
	readonly reason: string;
	readonly blockedByMutationId?: string | undefined;
	readonly blockedByTempId?: string | undefined;
}

export async function quarantineOfflineMutations(
	directives: readonly QuarantineMutationDirective[],
): Promise<void> {
	if (directives.length === 0) return;
	const byId = new Map(directives.map((d) => [d.mutationId, d]));

	for (const [id, dir] of byId.entries()) {
		const memMut = inMemoryMutationsMap.get(id);
		if (memMut) {
			applyMutationStatusFields(memMut, "quarantined", dir.reason, {
				blockedByMutationId: dir.blockedByMutationId,
				blockedByTempId: dir.blockedByTempId,
			});
		}
	}

	try {
		await withIdbTransactionRetry(async (db) => new Promise<void>((res, rej) => {
			const tx = db.transaction(MUTATIONS_STORE_NAME, "readwrite");
			const store = tx.objectStore(MUTATIONS_STORE_NAME);
			const req = store.getAll();
			req.onsuccess = () => {
				const all = Array.isArray(req.result) ? (req.result as OfflineMutation[]) : [];
				for (const item of all) {
					const dir = byId.get(item.mutationId);
					if (!dir) continue;
					applyMutationStatusFields(item, "quarantined", dir.reason, {
						blockedByMutationId: dir.blockedByMutationId,
						blockedByTempId: dir.blockedByTempId,
					});
					store.put(item);
				}
			};
			req.onerror = () => rej(req.error ?? new Error("Failed to read mutations for quarantine"));
			tx.oncomplete = () => res();
			tx.onerror = () => rej(tx.error ?? new Error("Failed to persist quarantined mutations"));
		}));
	} catch (idbErr: unknown) {
		logger.warn("[OfflineStorage] IDB quarantineOfflineMutations fell back to localStorage:", idbErr);
		const list = getLocalStorageMutations();
		let changed = false;
		for (const item of list) {
			const dir = byId.get(item.mutationId);
			if (!dir) continue;
			applyMutationStatusFields(item, "quarantined", dir.reason, {
				blockedByMutationId: dir.blockedByMutationId,
				blockedByTempId: dir.blockedByTempId,
			});
			changed = true;
		}
		if (changed) saveLocalStorageMutations(list);
	}
}

function isPlainObjectRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rewriteSingleMutationTempIds(
	item: OfflineMutation,
	tempToRealMap: ReadonlyMap<string, string>,
): boolean {
	if (item.status === "synced" || tempToRealMap.size === 0) return false;
	let changed = false;

	if (isTempOfflineId(item.entityId)) {
		const mappedEntityId = tempToRealMap.get(item.entityId);
		if (mappedEntityId && mappedEntityId !== item.entityId) {
			item.entityId = mappedEntityId;
			changed = true;
		}
	}

	if (Array.isArray(item.dependsOnTempIds) && item.dependsOnTempIds.length > 0) {
		const filtered = item.dependsOnTempIds.filter((dep) => !tempToRealMap.has(dep));
		if (filtered.length !== item.dependsOnTempIds.length) {
			item.dependsOnTempIds = filtered;
			changed = true;
		}
	}

	if (isPlainObjectRecord(item.payload)) {
		const rewrittenPayload = rewriteTempIdsDeep(item.payload, tempToRealMap);
		if (JSON.stringify(rewrittenPayload) !== JSON.stringify(item.payload)) {
			item.payload = rewrittenPayload;
			const oldHash = item.payloadHash;
			const nextHash = computePayloadHash(rewrittenPayload);
			item.payloadHash = nextHash;
			if (!item.idempotencyKey || (oldHash && item.idempotencyKey === `${item.mutationId}#${oldHash}`)) {
				item.idempotencyKey = createCompositeIdempotencyKey(item.mutationId, rewrittenPayload);
			}
			changed = true;
		}
	}

	return changed;
}

export async function rewriteTempIdsInPendingMutations(
	tempToRealMap: ReadonlyMap<string, string>,
): Promise<string[]> {
	if (tempToRealMap.size === 0) return [];
	const rewrittenIds = new Set<string>();

	for (const memMut of inMemoryMutationsMap.values()) {
		if (rewriteSingleMutationTempIds(memMut, tempToRealMap)) {
			rewrittenIds.add(memMut.mutationId);
		}
	}

	try {
		await withIdbTransactionRetry(async (db) => new Promise<void>((res, rej) => {
			const tx = db.transaction(MUTATIONS_STORE_NAME, "readwrite");
			const store = tx.objectStore(MUTATIONS_STORE_NAME);
			const req = store.getAll();
			req.onsuccess = () => {
				const all = Array.isArray(req.result) ? (req.result as OfflineMutation[]) : [];
				for (const item of all) {
					if (rewriteSingleMutationTempIds(item, tempToRealMap)) {
						rewrittenIds.add(item.mutationId);
						store.put(item);
					}
				}
			};
			req.onerror = () => rej(req.error ?? new Error("Failed to read mutations for tempId rewrite"));
			tx.oncomplete = () => res();
			tx.onerror = () => rej(tx.error ?? new Error("Failed to persist tempId rewrite in IDB"));
		}));
	} catch (idbErr: unknown) {
		logger.warn("[OfflineStorage] IDB rewriteTempIdsInPendingMutations fell back to localStorage:", idbErr);
		const list = getLocalStorageMutations();
		let lsChanged = false;
		for (const item of list) {
			if (rewriteSingleMutationTempIds(item, tempToRealMap)) {
				rewrittenIds.add(item.mutationId);
				lsChanged = true;
			}
		}
		if (lsChanged) saveLocalStorageMutations(list);
	}

	return Array.from(rewrittenIds);
}

export async function markMutationSynced(id: string): Promise<void> { await updateOfflineMutationStatus(id, "synced"); }

export async function deleteOfflineMutation(id: string): Promise<void> {
	inMemoryMutationsMap.delete(id);
	try {
		await withIdbTransactionRetry(async (db) => new Promise<void>((res, rej) => {
			const req = db.transaction(MUTATIONS_STORE_NAME, "readwrite").objectStore(MUTATIONS_STORE_NAME).delete(id);
			req.onsuccess = () => res();
			req.onerror = () => rej(req.error);
		}));
	} catch (err: unknown) {
		logger.debug(`[OfflineStorage] deleteOfflineMutation IDB delete fell back to localStorage (${id}):`, err);
		saveLocalStorageMutations(getLocalStorageMutations().filter((m) => m.mutationId !== id));
	}
}

export { deleteOfflineMutation as removeOfflineMutation };

export async function clearSyncedOfflineMutations(): Promise<number> {
	for (const [id, m] of inMemoryMutationsMap.entries()) {
		if (m.status === "synced") inMemoryMutationsMap.delete(id);
	}
	try {
		return await withIdbTransactionRetry(async (db) => new Promise<number>((res, rej) => {
			const tx = db.transaction(MUTATIONS_STORE_NAME, "readwrite");
			const store = tx.objectStore(MUTATIONS_STORE_NAME);
			const req = store.getAll();
			let removedCount = 0;
			req.onsuccess = () => {
				const all = Array.isArray(req.result) ? (req.result as OfflineMutation[]) : [];
				const synced = all.filter((m) => m.status === "synced");
				removedCount = synced.length;
				for (const item of synced) store.delete(item.mutationId);
			};
			req.onerror = () => rej(req.error ?? new Error("Failed to read synced mutations"));
			tx.oncomplete = () => res(removedCount);
			tx.onerror = () => rej(tx.error ?? new Error("Failed to clear synced mutations"));
			tx.onabort = () => rej(tx.error ?? new Error("Clear synced mutations transaction aborted"));
		}));
	} catch (err: unknown) {
		logger.debug("[OfflineStorage] clearSyncedOfflineMutations IDB clear fell back to localStorage:", err);
		const list = getLocalStorageMutations();
		const remaining = list.filter((m) => m.status !== "synced");
		const removed = list.length - remaining.length;
		saveLocalStorageMutations(remaining);
		return removed;
	}
}
