import {
	computePayloadHash,
	createCompositeIdempotencyKey,
	generateUuidV7,
} from "@dental/shared/sync/hashing";
import {
	isTempOfflineId,
	rewriteTempIdsDeep,
} from "@dental/shared/sync/tempIdResolver";
import { logger } from "../../../../utils/logger";
import {
	LOCAL_STORAGE_MUTATIONS_KEY,
	MUTATIONS_STORE_NAME,
	UNSCOPED_OFFLINE_ORG_SCOPE,
} from "../constants";
import { inMemoryMutationsMap } from "../idbMemory";
import {
	getLocalStorageMutations,
	removeFromLocalStorageSafe,
	saveLocalStorageMutations,
} from "../idbLocalStorageFallback";
import { withIdbTransactionRetry } from "../idbDatabase";
import { recoverStaleSyncingMutations } from "./idbMutationRecovery";
import { matchesOfflineEntityTypeFilter } from "../../types";
import type { MutationEntityType, MutationStatus, OfflineMutation } from "./types";

const PENDING_STATUSES: readonly MutationStatus[] = ["pending", "failed"];
const REWRITABLE_NON_SYNCED_STATUSES: readonly MutationStatus[] = ["pending", "failed", "quarantined"];

export interface OfflineMutationFilter {
	readonly entityType?: MutationEntityType | undefined;
	readonly organizationId?: string | undefined;
	readonly limit?: number | undefined;
}

function normalizeRequiredOrganizationId(raw: string | null | undefined): string | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (!trimmed || trimmed === UNSCOPED_OFFLINE_ORG_SCOPE) return null;
	return trimmed;
}

function isPlainObjectRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOfflineMutation(value: unknown): value is OfflineMutation {
	return (
		isPlainObjectRecord(value) &&
		typeof value.mutationId === "string" &&
		typeof value.status === "string"
	);
}

function getStatusIndex(store: IDBObjectStore): IDBIndex | null {
	if (typeof store.index !== "function") return null;
	const hasIndex =
		Boolean(store.indexNames) &&
		(typeof store.indexNames.contains === "function"
			? store.indexNames.contains("status")
			: Array.from(store.indexNames).includes("status"));
	if (!hasIndex) return null;
	try {
		return store.index("status");
	} catch (err: unknown) {
		logger.debug("[OfflineStorage] status index unavailable, falling back to store scan:", err);
		return null;
	}
}

function hasKeyRangeOnly(): boolean {
	return typeof IDBKeyRange !== "undefined" && typeof IDBKeyRange.only === "function";
}

function matchesFilter(
	m: OfflineMutation,
	allowedStatuses: readonly MutationStatus[],
	filter?: OfflineMutationFilter,
): boolean {
	if (!allowedStatuses.includes(m.status)) return false;
	const requiredOrgId = normalizeRequiredOrganizationId(filter?.organizationId);
	if (!requiredOrgId) return false;
	const mutationOrgId = normalizeRequiredOrganizationId(m.organizationId);
	if (!mutationOrgId || mutationOrgId !== requiredOrgId) return false;
	if (!matchesOfflineEntityTypeFilter(m.entityType, filter?.entityType)) return false;
	return true;
}

function filterAndSortMutations(
	list: readonly OfflineMutation[],
	allowedStatuses: readonly MutationStatus[],
	filter?: OfflineMutationFilter,
): OfflineMutation[] {
	const sorted = list
		.filter((m) => matchesFilter(m, allowedStatuses, filter))
		.sort((a, b) => a.timestampMs - b.timestampMs);
	if (typeof filter?.limit === "number" && filter.limit > 0) {
		return sorted.slice(0, filter.limit);
	}
	return sorted;
}

function mergeFallbackMutations(): OfflineMutation[] {
	const list = getLocalStorageMutations();
	const mapItems = Array.from(inMemoryMutationsMap.values());
	if (list.length === 0) return mapItems;
	const existingIds = new Set(list.map((l) => l.mutationId));
	return [...list, ...mapItems.filter((m) => !existingIds.has(m.mutationId))];
}

function readMutationsByStatuses(
	store: IDBObjectStore,
	statuses: readonly MutationStatus[],
	filter?: OfflineMutationFilter,
): Promise<OfflineMutation[]> {
	const statusIdx = getStatusIndex(store);
	const canUseIndex = statusIdx !== null && hasKeyRangeOnly();

	if (canUseIndex && typeof statusIdx.openCursor === "function") {
		// Scan full status bucket(s) WITHOUT truncating on filter.limit so callers sort by timestampMs first.
		return new Promise<OfflineMutation[]>((resolve, reject) => {
			const collected: OfflineMutation[] = [];
			let idxCursor = 0;
			const nextStatus = () => {
				if (idxCursor >= statuses.length) {
					resolve(collected);
					return;
				}
				const status = statuses[idxCursor++];
				if (!status) {
					resolve(collected);
					return;
				}
				const req = statusIdx.openCursor(IDBKeyRange.only(status));
				req.onsuccess = () => {
					const cursor = req.result;
					if (!cursor) {
						nextStatus();
						return;
					}
					if (isOfflineMutation(cursor.value) && matchesFilter(cursor.value, statuses, filter)) {
						collected.push(cursor.value);
					}
					cursor.continue();
				};
				req.onerror = () => reject(req.error ?? new Error("Failed to scan status cursor"));
			};
			nextStatus();
		});
	}

	if (canUseIndex && typeof statusIdx.getAll === "function") {
		return Promise.all(
			statuses.map(
				(status) =>
					new Promise<OfflineMutation[]>((resolve, reject) => {
						const req = statusIdx.getAll(IDBKeyRange.only(status));
						req.onsuccess = () => {
							const rows = Array.isArray(req.result) ? req.result.filter(isOfflineMutation) : [];
							resolve(rows);
						};
						req.onerror = () => reject(req.error ?? new Error(`Failed to read ${status} mutations from index`));
					}),
			),
		).then((groups) => groups.flat());
	}

	if (typeof store.openCursor === "function") {
		return new Promise<OfflineMutation[]>((resolve, reject) => {
			const collected: OfflineMutation[] = [];
			const req = store.openCursor();
			req.onsuccess = () => {
				const cursor = req.result;
				if (!cursor) {
					resolve(collected);
					return;
				}
				if (isOfflineMutation(cursor.value) && matchesFilter(cursor.value, statuses, filter)) {
					collected.push(cursor.value);
				}
				cursor.continue();
			};
			req.onerror = () => reject(req.error ?? new Error("Failed to scan mutations cursor"));
		});
	}

	return new Promise<OfflineMutation[]>((resolve, reject) => {
		const req = store.getAll();
		req.onsuccess = () => {
			resolve(Array.isArray(req.result) ? req.result.filter(isOfflineMutation) : []);
		};
		req.onerror = () => reject(req.error ?? new Error("Failed to read mutations from IDB"));
	});
}

export async function countPendingOfflineMutations(
	filter?: OfflineMutationFilter,
): Promise<number> {
	const requiredOrgId = normalizeRequiredOrganizationId(filter?.organizationId);
	if (!requiredOrgId) {
		return 0;
	}
	const scopedFilter: OfflineMutationFilter = { ...filter, organizationId: requiredOrgId };
	try {
		return await withIdbTransactionRetry(async (db) => {
			const store = db.transaction(MUTATIONS_STORE_NAME, "readonly").objectStore(MUTATIONS_STORE_NAME);
			const rows = await readMutationsByStatuses(store, PENDING_STATUSES, scopedFilter);
			return rows.filter((m) => matchesFilter(m, PENDING_STATUSES, scopedFilter)).length;
		});
	} catch (err: unknown) {
		logger.warn("[OfflineStorage] IDB countPending failed, using LocalStorage fallback", err);
		return mergeFallbackMutations().filter((m) => matchesFilter(m, PENDING_STATUSES, scopedFilter)).length;
	}
}

export async function getPendingOfflineMutations(filter?: OfflineMutationFilter): Promise<OfflineMutation[]> {
	const requiredOrgId = normalizeRequiredOrganizationId(filter?.organizationId);
	if (!requiredOrgId) {
		return [];
	}
	const scopedFilter: OfflineMutationFilter = { ...filter, organizationId: requiredOrgId };
	try {
		await recoverStaleSyncingMutations(60000);
		const mutations = await withIdbTransactionRetry(async (db) => {
			const store = db.transaction(MUTATIONS_STORE_NAME, "readonly").objectStore(MUTATIONS_STORE_NAME);
			return await readMutationsByStatuses(store, PENDING_STATUSES, scopedFilter);
		});
		return filterAndSortMutations(mutations, PENDING_STATUSES, scopedFilter);
	} catch (err: unknown) {
		logger.warn("[OfflineStorage] IDB getPending failed, using LocalStorage fallback", err);
		return filterAndSortMutations(mergeFallbackMutations(), PENDING_STATUSES, scopedFilter);
	}
}

export async function listQuarantinedOfflineMutations(filter?: OfflineMutationFilter): Promise<OfflineMutation[]> {
	const requiredOrgId = normalizeRequiredOrganizationId(filter?.organizationId);
	if (!requiredOrgId) {
		return [];
	}
	const scopedFilter: OfflineMutationFilter = { ...filter, organizationId: requiredOrgId };
	let rows: OfflineMutation[] = [];
	try {
		rows = await withIdbTransactionRetry(async (db) => {
			const store = db.transaction(MUTATIONS_STORE_NAME, "readonly").objectStore(MUTATIONS_STORE_NAME);
			return await readMutationsByStatuses(store, ["quarantined"], scopedFilter);
		});
	} catch (err: unknown) {
		logger.warn("[OfflineStorage] IDB listQuarantined failed, using LocalStorage fallback", err);
		rows = mergeFallbackMutations();
	}
	return filterAndSortMutations(rows, ["quarantined"], scopedFilter);
}

export async function getOfflineMutationById(id: string): Promise<OfflineMutation | null> {
	try {
		return await withIdbTransactionRetry(async (db) => new Promise<OfflineMutation | null>((res, rej) => {
			const req = db.transaction(MUTATIONS_STORE_NAME, "readonly").objectStore(MUTATIONS_STORE_NAME).get(id);
			req.onsuccess = () => res(isOfflineMutation(req.result) ? req.result : null);
			req.onerror = () => rej(req.error ?? new Error("Failed to get mutation"));
		}));
	} catch (err: unknown) {
		logger.debug(`[OfflineStorage] getOfflineMutationById IDB read fell back to localStorage (${id}):`, err);
		return getLocalStorageMutations().find((m) => m.mutationId === id) ?? null;
	}
}

const FAILED_RETRY_BASE_DELAY_MS = 15_000;
const FAILED_RETRY_MAX_DELAY_MS = 5 * 60_000;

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
	if (status === "syncing") {
		item.syncingStartedAtMs = Date.now();
		item.nextRetryAtMs = undefined;
	} else if (status === "pending") {
		item.syncingStartedAtMs = undefined;
		item.nextRetryAtMs = undefined;
	} else if (status === "failed") {
		item.syncingStartedAtMs = undefined;
		item.retryCount = (item.retryCount || 0) + 1;
		item.lastError = error || "Неизвестная ошибка синхронизации";
		const backoffMs = Math.min(
			FAILED_RETRY_MAX_DELAY_MS,
			FAILED_RETRY_BASE_DELAY_MS * Math.pow(2, Math.min(6, Math.max(0, item.retryCount - 1))),
		);
		item.nextRetryAtMs = Date.now() + backoffMs;
	} else if (status === "quarantined") {
		item.syncingStartedAtMs = undefined;
		item.nextRetryAtMs = undefined;
		item.lastError = error || "Операция отложена для проверки";
		if (blockMeta?.blockedByMutationId !== undefined) {
			item.blockedByMutationId = blockMeta.blockedByMutationId;
		}
		if (blockMeta?.blockedByTempId !== undefined) {
			item.blockedByTempId = blockMeta.blockedByTempId;
		}
	} else if (status === "synced") {
		item.syncingStartedAtMs = undefined;
		item.nextRetryAtMs = undefined;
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
				const raw: unknown = req.result;
				if (!isOfflineMutation(raw)) { res(); return; }
				applyMutationStatusFields(raw, status, error);
				const putReq = store.put(raw);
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
			// Direct primary-key reads: O(K log N) instead of full-table getAll().
			for (const [id, dir] of byId.entries()) {
				const req = store.get(id);
				req.onsuccess = () => {
					const raw: unknown = req.result;
					if (!isOfflineMutation(raw)) return;
					applyMutationStatusFields(raw, "quarantined", dir.reason, {
						blockedByMutationId: dir.blockedByMutationId,
						blockedByTempId: dir.blockedByTempId,
					});
					store.put(raw);
				};
				req.onerror = () => rej(req.error ?? new Error(`Failed to read mutation ${id} for quarantine`));
			}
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

function rewriteSingleMutationTempIds(
	item: OfflineMutation,
	tempToRealMap: ReadonlyMap<string, string>,
): boolean {
	if (item.status === "synced" || item.status === "syncing" || tempToRealMap.size === 0) return false;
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
			const isDirectRestDoc = item.entityType === "DOCUMENT_DRAFT";
			if (isDirectRestDoc) {
				if (!item.idempotencyKey || (oldHash && item.idempotencyKey === `${item.mutationId}#${oldHash}`)) {
					item.idempotencyKey = item.mutationId;
				}
			} else if (!item.idempotencyKey || (oldHash && item.idempotencyKey === `${item.mutationId}#${oldHash}`)) {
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
	const syncingIds = new Set<string>();

	for (const memMut of inMemoryMutationsMap.values()) {
		if (memMut.status === "syncing") {
			syncingIds.add(memMut.mutationId);
			continue;
		}
		if (rewriteSingleMutationTempIds(memMut, tempToRealMap)) {
			rewrittenIds.add(memMut.mutationId);
		}
	}

	try {
		await withIdbTransactionRetry(async (db) => new Promise<void>((res, rej) => {
			const tx = db.transaction(MUTATIONS_STORE_NAME, "readwrite");
			const store = tx.objectStore(MUTATIONS_STORE_NAME);
			const statusIdx = getStatusIndex(store);

			const handleCandidate = (raw: unknown, updateFn?: (item: OfflineMutation) => void) => {
				if (!isOfflineMutation(raw)) return;
				if (syncingIds.has(raw.mutationId)) return;
				if (rewriteSingleMutationTempIds(raw, tempToRealMap)) {
					rewrittenIds.add(raw.mutationId);
					if (updateFn) updateFn(raw);
					else store.put(raw);
				}
			};

			if (statusIdx !== null && hasKeyRangeOnly() && typeof statusIdx.openCursor === "function") {
				let sIdx = 0;
				const nextStatus = () => {
					if (sIdx >= REWRITABLE_NON_SYNCED_STATUSES.length) return;
					const status = REWRITABLE_NON_SYNCED_STATUSES[sIdx++];
					if (!status) return;
					const req = statusIdx.openCursor(IDBKeyRange.only(status));
					req.onsuccess = () => {
						const cursor = req.result;
						if (!cursor) {
							nextStatus();
							return;
						}
						handleCandidate(cursor.value, (updated) => {
							if (typeof cursor.update === "function") cursor.update(updated);
							else store.put(updated);
						});
						cursor.continue();
					};
					req.onerror = () => rej(req.error ?? new Error("Failed to scan non-synced mutations for tempId rewrite"));
				};
				nextStatus();
			} else if (typeof store.openCursor === "function") {
				const req = store.openCursor();
				req.onsuccess = () => {
					const cursor = req.result;
					if (!cursor) return;
					handleCandidate(cursor.value, (updated) => {
						if (typeof cursor.update === "function") cursor.update(updated);
						else store.put(updated);
					});
					cursor.continue();
				};
				req.onerror = () => rej(req.error ?? new Error("Failed to scan mutations cursor for tempId rewrite"));
			} else {
				const req = store.getAll();
				req.onsuccess = () => {
					const rows = Array.isArray(req.result) ? req.result : [];
					for (const raw of rows) handleCandidate(raw);
				};
				req.onerror = () => rej(req.error ?? new Error("Failed to read mutations for tempId rewrite"));
			}

			tx.oncomplete = () => res();
			tx.onerror = () => rej(tx.error ?? new Error("Failed to persist tempId rewrite in IDB"));
		}));
	} catch (idbErr: unknown) {
		logger.warn("[OfflineStorage] IDB rewriteTempIdsInPendingMutations fell back to localStorage:", idbErr);
		const list = getLocalStorageMutations();
		let lsChanged = false;
		for (const item of list) {
			if (syncingIds.has(item.mutationId)) continue;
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

export interface ResetMutationForRetryOptions {
	/** Set true only when payload was edited into a distinct operation; otherwise keep idempotencyKey for safe replay. */
	readonly rotateIdempotencyKey?: boolean | undefined;
}

function applyResetForRetryFields(
	item: OfflineMutation,
	options?: ResetMutationForRetryOptions,
): void {
	item.status = "pending";
	item.retryCount = 0;
	item.syncingStartedAtMs = undefined;
	item.nextRetryAtMs = undefined;
	item.lastError = undefined;
	item.blockedByMutationId = undefined;
	item.blockedByTempId = undefined;
	if (options?.rotateIdempotencyKey) {
		item.idempotencyKey = generateUuidV7();
	}
}

/**
 * Moves a quarantined/failed mutation back to "pending" while resetting retryCount
 * and preserving its payload (and idempotencyKey unless explicitly rotated).
 */
export async function resetOfflineMutationForRetry(
	mutationId: string,
	options?: ResetMutationForRetryOptions,
): Promise<OfflineMutation | null> {
	let updated: OfflineMutation | null = null;
	const memMut = inMemoryMutationsMap.get(mutationId);
	if (memMut) {
		applyResetForRetryFields(memMut, options);
		updated = { ...memMut };
	}
	try {
		await withIdbTransactionRetry(async (db) => new Promise<void>((res, rej) => {
			const tx = db.transaction(MUTATIONS_STORE_NAME, "readwrite");
			const store = tx.objectStore(MUTATIONS_STORE_NAME);
			const req = store.get(mutationId);
			req.onsuccess = () => {
				const raw: unknown = req.result;
				if (!isOfflineMutation(raw)) {
					res();
					return;
				}
				applyResetForRetryFields(raw, options);
				updated = { ...raw };
				const putReq = store.put(raw);
				putReq.onsuccess = () => res();
				putReq.onerror = () => rej(putReq.error);
			};
			req.onerror = () => rej(req.error);
		}));
	} catch (idbErr: unknown) {
		logger.warn("[OfflineStorage] IDB resetOfflineMutationForRetry fell back to localStorage:", idbErr);
		const list = getLocalStorageMutations();
		const item = list.find((m) => m.mutationId === mutationId);
		if (item) {
			applyResetForRetryFields(item, options);
			updated = { ...item };
			saveLocalStorageMutations(list);
		}
	}
	return updated;
}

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

export interface PurgeOfflineMutationsOptions {
	/** When provided (non-empty, non-unscoped), keeps ONLY mutations owned by this organization and removes all others. When omitted/null, wipes ALL mutations. */
	readonly keepOrganizationId?: string | null | undefined;
}

/**
 * Purges offline outbox mutations across RAM, localStorage (including chunks), and IndexedDB
 * to enforce 152-FZ cross-tenant isolation on logout, org switch, or chairside operator switch.
 */
export async function purgeOfflineMutations(
	options: PurgeOfflineMutationsOptions = {},
): Promise<number> {
	const keepOrgId = normalizeRequiredOrganizationId(options.keepOrganizationId);
	const shouldKeep = (orgId: string | undefined): boolean =>
		keepOrgId !== null && normalizeRequiredOrganizationId(orgId) === keepOrgId;

	let removedCount = 0;

	for (const [id, mut] of Array.from(inMemoryMutationsMap.entries())) {
		if (!shouldKeep(mut.organizationId)) {
			inMemoryMutationsMap.delete(id);
			removedCount += 1;
		}
	}

	const lsMutations = getLocalStorageMutations();
	if (keepOrgId === null) {
		if (lsMutations.length > 0) {
			removedCount += lsMutations.length;
		}
		removeFromLocalStorageSafe(LOCAL_STORAGE_MUTATIONS_KEY);
	} else if (lsMutations.length > 0) {
		const keptLs = lsMutations.filter((m) => shouldKeep(m.organizationId));
		const lsRemoved = lsMutations.length - keptLs.length;
		if (lsRemoved > 0) {
			removedCount += lsRemoved;
			if (keptLs.length === 0) {
				removeFromLocalStorageSafe(LOCAL_STORAGE_MUTATIONS_KEY);
			} else {
				saveLocalStorageMutations(keptLs);
			}
		}
	}

	try {
		const idbRemoved = await withIdbTransactionRetry(async (db) => {
			if (!db.objectStoreNames.contains(MUTATIONS_STORE_NAME)) return 0;
			return new Promise<number>((resolve, reject) => {
				const tx = db.transaction(MUTATIONS_STORE_NAME, "readwrite");
				const store = tx.objectStore(MUTATIONS_STORE_NAME);
				let deleted = 0;

				if (keepOrgId === null && typeof store.clear === "function") {
					if (typeof store.count === "function") {
						const countReq = store.count();
						countReq.onsuccess = () => {
							deleted = typeof countReq.result === "number" && Number.isFinite(countReq.result)
								? countReq.result
								: 0;
							const clearReq = store.clear();
							clearReq.onsuccess = () => {
								// deleted already holds pre-clear store.count()
							};
							clearReq.onerror = () => reject(clearReq.error ?? new Error("Failed to clear mutations store"));
						};
						countReq.onerror = () => reject(countReq.error ?? new Error("Failed to count mutations before clear"));
					} else {
						const req = store.clear();
						req.onsuccess = () => {
							deleted = Math.max(deleted, 0);
						};
						req.onerror = () => reject(req.error ?? new Error("Failed to clear mutations store"));
					}
				} else if (typeof store.openCursor === "function") {
					const req = store.openCursor();
					req.onsuccess = () => {
						const cursor = req.result;
						if (!cursor) return;
						const raw: unknown = cursor.value;
						const mutOrg = isOfflineMutation(raw) ? raw.organizationId : undefined;
						if (!shouldKeep(mutOrg)) {
							if (typeof cursor.delete === "function") {
								cursor.delete();
							} else if (isOfflineMutation(raw)) {
								store.delete(raw.mutationId);
							}
							deleted += 1;
						}
						cursor.continue();
					};
					req.onerror = () => reject(req.error ?? new Error("Failed to scan mutations cursor during purge"));
				} else if (typeof store.getAll === "function") {
					const req = store.getAll();
					req.onsuccess = () => {
						const rows = Array.isArray(req.result) ? req.result : [];
						for (const raw of rows) {
							if (!isOfflineMutation(raw)) continue;
							if (!shouldKeep(raw.organizationId)) {
								store.delete(raw.mutationId);
								deleted += 1;
							}
						}
					};
					req.onerror = () => reject(req.error ?? new Error("Failed to read mutations during purge"));
				} else if (typeof store.getAllKeys === "function") {
					const req = store.getAllKeys();
					req.onsuccess = () => {
						const keys = Array.isArray(req.result) ? req.result : [];
						for (const key of keys) {
							store.delete(key);
							deleted += 1;
						}
					};
					req.onerror = () => reject(req.error ?? new Error("Failed to read mutation keys during purge"));
				}

				tx.oncomplete = () => resolve(deleted);
				tx.onerror = () => reject(tx.error ?? new Error("Failed to purge mutations from IDB"));
				tx.onabort = () => reject(tx.error ?? new Error("Purge mutations transaction aborted"));
			});
		});
		removedCount += idbRemoved;
	} catch (err: unknown) {
		logger.warn("[OfflineStorage] Failed to purge offline mutations from IDB:", err);
	}

	return removedCount;
}

export async function clearSyncedOfflineMutations(
	organizationId?: string | null,
): Promise<number> {
	const requiredOrgId = normalizeRequiredOrganizationId(organizationId);
	if (!requiredOrgId) {
		return 0;
	}
	const isScopedSynced = (item: OfflineMutation): boolean =>
		item.status === "synced" && normalizeRequiredOrganizationId(item.organizationId) === requiredOrgId;

	for (const [id, m] of inMemoryMutationsMap.entries()) {
		if (isScopedSynced(m)) inMemoryMutationsMap.delete(id);
	}
	try {
		return await withIdbTransactionRetry(async (db) => new Promise<number>((res, rej) => {
			const tx = db.transaction(MUTATIONS_STORE_NAME, "readwrite");
			const store = tx.objectStore(MUTATIONS_STORE_NAME);
			const statusIdx = getStatusIndex(store);
			let removedCount = 0;

			if (statusIdx !== null && hasKeyRangeOnly() && typeof statusIdx.openCursor === "function") {
				const req = statusIdx.openCursor(IDBKeyRange.only("synced"));
				req.onsuccess = () => {
					const cursor = req.result;
					if (!cursor) return;
					if (isOfflineMutation(cursor.value) && isScopedSynced(cursor.value)) {
						if (typeof cursor.delete === "function") {
							cursor.delete();
						} else {
							store.delete(cursor.value.mutationId);
						}
						removedCount++;
					}
					cursor.continue();
				};
				req.onerror = () => rej(req.error ?? new Error("Failed to scan synced mutations cursor"));
			} else if (typeof store.openCursor === "function") {
				const req = store.openCursor();
				req.onsuccess = () => {
					const cursor = req.result;
					if (!cursor) return;
					if (isOfflineMutation(cursor.value) && isScopedSynced(cursor.value)) {
						if (typeof cursor.delete === "function") {
							cursor.delete();
						} else {
							store.delete(cursor.value.mutationId);
						}
						removedCount++;
					}
					cursor.continue();
				};
				req.onerror = () => rej(req.error ?? new Error("Failed to scan mutations cursor for cleanup"));
			} else {
				const req = store.getAll();
				req.onsuccess = () => {
					const all = Array.isArray(req.result) ? req.result.filter(isOfflineMutation) : [];
					for (const item of all) {
						if (isScopedSynced(item)) {
							removedCount++;
							store.delete(item.mutationId);
						}
					}
				};
				req.onerror = () => rej(req.error ?? new Error("Failed to read synced mutations"));
			}

			tx.oncomplete = () => res(removedCount);
			tx.onerror = () => rej(tx.error ?? new Error("Failed to clear synced mutations"));
			tx.onabort = () => rej(tx.error ?? new Error("Clear synced mutations transaction aborted"));
		}));
	} catch (err: unknown) {
		logger.debug("[OfflineStorage] clearSyncedOfflineMutations IDB clear fell back to localStorage:", err);
		const list = getLocalStorageMutations();
		const remaining = list.filter((m) => !isScopedSynced(m));
		const removed = list.length - remaining.length;
		saveLocalStorageMutations(remaining);
		return removed;
	}
}
