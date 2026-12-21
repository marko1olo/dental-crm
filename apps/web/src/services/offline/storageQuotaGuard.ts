/**
 * Client Offline Storage Quota Guard & Protected LRU Cache Eviction (W21).
 *
 * Guarantees:
 * 1. Requests durable browser persistence via `navigator.storage.persist()` with graceful fallback
 *    (never throws in headless/JSDOM/Safari environments lacking StorageManager).
 * 2. Computes `usage / quota` ratio and triggers LRU eviction of heavy image/preview caches
 *    when utilization reaches `>= 75%`.
 * 3. IRONCLAD SAFETY INVARIANT: Pending mutation queues, unsynced clinical drafts, voice chunks,
 *    and staff audit stores are NEVER evicted under any quota pressure.
 */

import { logger } from "../../utils/logger";
import {
	APPOINTMENT_DRAFT_KEY_PREFIX,
	CASH_RECEIPT_DRAFT_KEY_PREFIX,
	CLINICAL_CACHE_STORE_NAME,
	DICOM_LOCAL_SLICES_STORE_NAME,
	DICOM_LOCAL_STUDIES_STORE_NAME,
	DICOM_PENDING_STUDIES_STORE_NAME,
	DICOM_WORKBENCH_DRAFTS_STORE_NAME,
	DICTATION_SPOOL_STORE_NAME,
	DRAFTS_STORE_NAME,
	FORM_043_DRAFT_KEY_PREFIX,
	L2_MUTATIONS_STORE_NAME,
	LOCAL_STORAGE_DRAFTS_PREFIX,
	LOCAL_STORAGE_MUTATIONS_KEY,
	MEDIA_BLOBS_STORE_NAME,
	MEDIA_ITEMS_STORE_NAME,
	MPR_WORKBENCH_DRAFTS_STORE_NAME,
	MUTATIONS_STORE_NAME,
	ODONTOGRAM_DRAFT_KEY_PREFIX,
	PATIENT_BOOKINGS_QUEUE_STORE_NAME,
	PENDING_SPEECH_CHUNKS_STORE_NAME,
	PENDING_VISIT_SAVES_STORE_NAME,
	PRESCRIPTION_DRAFT_KEY_PREFIX,
	STAFF_AUDIT_STORE_NAME,
	VISIT_DRAFT_KEY_PREFIX,
	VOICE_TRANSCRIPTIONS_STORE_NAME,
} from "./storage/constants";
import { isIndexedDbAvailable, openOfflineOutboxDb } from "./storage/idbDatabase";

export const DEFAULT_QUOTA_EVICTION_THRESHOLD_RATIO = 0.75;
export const DEFAULT_QUOTA_TARGET_RATIO = 0.6;

/**
 * Stores containing unsynced user mutations or clinical drafts.
 * Eviction of any key inside these stores is strictly forbidden.
 */
export const PROTECTED_OFFLINE_QUEUE_STORES: ReadonlySet<string> = new Set([
	MUTATIONS_STORE_NAME,
	DRAFTS_STORE_NAME,
	PENDING_VISIT_SAVES_STORE_NAME,
	PENDING_SPEECH_CHUNKS_STORE_NAME,
	VOICE_TRANSCRIPTIONS_STORE_NAME,
	DICTATION_SPOOL_STORE_NAME,
	PATIENT_BOOKINGS_QUEUE_STORE_NAME,
	L2_MUTATIONS_STORE_NAME,
	DICOM_PENDING_STUDIES_STORE_NAME,
	DICOM_WORKBENCH_DRAFTS_STORE_NAME,
	MPR_WORKBENCH_DRAFTS_STORE_NAME,
	STAFF_AUDIT_STORE_NAME,
	"outbox",
	"outbox_mutations",
	"sync_queue",
]);

export const PROTECTED_LOCAL_STORAGE_PREFIXES: readonly string[] = [
	LOCAL_STORAGE_MUTATIONS_KEY,
	LOCAL_STORAGE_DRAFTS_PREFIX,
	VISIT_DRAFT_KEY_PREFIX,
	FORM_043_DRAFT_KEY_PREFIX,
	ODONTOGRAM_DRAFT_KEY_PREFIX,
	PRESCRIPTION_DRAFT_KEY_PREFIX,
	CASH_RECEIPT_DRAFT_KEY_PREFIX,
	APPOINTMENT_DRAFT_KEY_PREFIX,
];

/**
 * Heavy preview/imaging caches eligible for LRU eviction (ordered from heaviest/lowest-risk first).
 */
export const EVICTABLE_PREVIEW_CACHE_STORES: readonly string[] = [
	DICOM_LOCAL_SLICES_STORE_NAME,
	MEDIA_BLOBS_STORE_NAME,
	DICOM_LOCAL_STUDIES_STORE_NAME,
	MEDIA_ITEMS_STORE_NAME,
	CLINICAL_CACHE_STORE_NAME,
];

export interface StorageManagerLike {
	readonly persist?: (() => Promise<boolean>) | undefined;
	readonly persisted?: (() => Promise<boolean>) | undefined;
	readonly estimate?:
		| (() => Promise<{ readonly usage?: number | undefined; readonly quota?: number | undefined }>)
		| undefined;
}

export interface PersistenceRequestResult {
	readonly supported: boolean;
	readonly persisted: boolean;
	readonly alreadyPersisted: boolean;
}

export interface QuotaEvaluationResult {
	readonly supported: boolean;
	readonly usageBytes: number;
	readonly quotaBytes: number;
	readonly usageRatio: number;
	readonly percentUsed: number;
	readonly thresholdRatio: number;
	readonly evictionRequired: boolean;
}

export interface CacheEvictionCandidate {
	readonly storeName: string;
	readonly key: string;
	readonly sizeBytes: number;
	readonly lastAccessedAtMs: number;
	readonly isUnsyncedPending?: boolean | undefined;
}

export interface LruEvictionPlan {
	readonly evictEntries: readonly CacheEvictionCandidate[];
	readonly freedBytes: number;
	readonly skippedProtectedCount: number;
}

export interface StorageQuotaGuardOptions {
	readonly storageManager?: StorageManagerLike | null | undefined;
	readonly thresholdRatio?: number | undefined;
	readonly targetRatio?: number | undefined;
	readonly requestPersist?: boolean | undefined;
	readonly listEvictableEntries?: (() => Promise<readonly CacheEvictionCandidate[]>) | undefined;
	readonly deleteEvictedEntry?:
		| ((entry: CacheEvictionCandidate) => Promise<void>)
		| undefined;
}

export interface StorageQuotaGuardReport {
	readonly persistence: PersistenceRequestResult;
	readonly quota: QuotaEvaluationResult;
	readonly evictionTriggered: boolean;
	readonly evictedCount: number;
	readonly freedBytes: number;
	readonly skippedProtectedCount: number;
	readonly evictedEntries: readonly CacheEvictionCandidate[];
}

function getDefaultStorageManager(): StorageManagerLike | null {
	if (typeof navigator === "undefined" || !navigator.storage) {
		return null;
	}
	return navigator.storage;
}

/**
 * Returns true if a store name or storage key belongs to the protected unsynced queue or drafts.
 */
export function isProtectedOfflineQueueTarget(storeOrKey: string): boolean {
	const normalized = storeOrKey.trim();
	if (normalized.length === 0) {
		return true;
	}
	if (PROTECTED_OFFLINE_QUEUE_STORES.has(normalized)) {
		return true;
	}
	const lower = normalized.toLowerCase();
	if (
		lower.includes("outbox") ||
		lower.includes("mutation") ||
		lower.includes("pending_") ||
		lower.startsWith("pending")
	) {
		return true;
	}
	for (const prefix of PROTECTED_LOCAL_STORAGE_PREFIXES) {
		if (normalized.startsWith(prefix)) {
			return true;
		}
	}
	return false;
}

/**
 * Requests persistent browser storage so the OS does not silently wipe clinical drafts.
 * Gracefully degrades on environments where StorageManager.persist() is unavailable.
 */
export async function requestPersistentOfflineStorage(
	storageManager?: StorageManagerLike | null,
): Promise<PersistenceRequestResult> {
	const manager = storageManager === undefined ? getDefaultStorageManager() : storageManager;
	if (!manager) {
		return { supported: false, persisted: false, alreadyPersisted: false };
	}

	try {
		if (typeof manager.persisted === "function") {
			const already = await manager.persisted();
			if (already) {
				return { supported: true, persisted: true, alreadyPersisted: true };
			}
		}

		if (typeof manager.persist === "function") {
			const granted = await manager.persist();
			return { supported: true, persisted: Boolean(granted), alreadyPersisted: false };
		}

		return { supported: false, persisted: false, alreadyPersisted: false };
	} catch (err: unknown) {
		logger.warn("[StorageQuotaGuard] Persistent storage request failed; continuing gracefully:", err);
		return { supported: false, persisted: false, alreadyPersisted: false };
	}
}

/**
 * Evaluates current storage usage vs quota ratio.
 */
export async function evaluateStorageQuota(
	storageManager?: StorageManagerLike | null,
	thresholdRatio = DEFAULT_QUOTA_EVICTION_THRESHOLD_RATIO,
): Promise<QuotaEvaluationResult> {
	const safeThreshold = Math.min(0.99, Math.max(0.1, thresholdRatio));
	const manager = storageManager === undefined ? getDefaultStorageManager() : storageManager;
	if (!manager || typeof manager.estimate !== "function") {
		return {
			supported: false,
			usageBytes: 0,
			quotaBytes: 0,
			usageRatio: 0,
			percentUsed: 0,
			thresholdRatio: safeThreshold,
			evictionRequired: false,
		};
	}

	try {
		const est = await manager.estimate();
		const usageBytes =
			typeof est.usage === "number" && Number.isFinite(est.usage) && est.usage >= 0
				? est.usage
				: 0;
		const quotaBytes =
			typeof est.quota === "number" && Number.isFinite(est.quota) && est.quota > 0
				? est.quota
				: 0;
		const usageRatio = quotaBytes > 0 ? Math.min(1, usageBytes / quotaBytes) : 0;
		const percentUsed = Math.round(usageRatio * 100);

		return {
			supported: true,
			usageBytes,
			quotaBytes,
			usageRatio,
			percentUsed,
			thresholdRatio: safeThreshold,
			evictionRequired: quotaBytes > 0 && usageRatio >= safeThreshold,
		};
	} catch (err: unknown) {
		logger.warn("[StorageQuotaGuard] Storage quota estimation failed:", err);
		return {
			supported: false,
			usageBytes: 0,
			quotaBytes: 0,
			usageRatio: 0,
			percentUsed: 0,
			thresholdRatio: safeThreshold,
			evictionRequired: false,
		};
	}
}

/**
 * Pure deterministic LRU planner.
 * Strictly skips any protected queue/draft store or unsynced entry, then picks oldest entries
 * until `bytesToFree` is reached.
 */
export function planLruCacheEviction(
	candidates: readonly CacheEvictionCandidate[],
	bytesToFree: number,
): LruEvictionPlan {
	if (bytesToFree <= 0 || candidates.length === 0) {
		return { evictEntries: [], freedBytes: 0, skippedProtectedCount: 0 };
	}

	const eligible: CacheEvictionCandidate[] = [];
	let skippedProtectedCount = 0;

	for (const entry of candidates) {
		if (
			entry.isUnsyncedPending === true ||
			isProtectedOfflineQueueTarget(entry.storeName) ||
			isProtectedOfflineQueueTarget(entry.key)
		) {
			skippedProtectedCount++;
			continue;
		}
		eligible.push(entry);
	}

	// Sort strictly by LRU timestamp (oldest first), with deterministic tie-breaking by key.
	eligible.sort((a, b) => {
		if (a.lastAccessedAtMs !== b.lastAccessedAtMs) {
			return a.lastAccessedAtMs - b.lastAccessedAtMs;
		}
		if (a.storeName !== b.storeName) {
			return a.storeName.localeCompare(b.storeName);
		}
		return a.key.localeCompare(b.key);
	});

	const evictEntries: CacheEvictionCandidate[] = [];
	let freedBytes = 0;

	for (const item of eligible) {
		if (freedBytes >= bytesToFree) {
			break;
		}
		evictEntries.push(item);
		freedBytes += Math.max(0, item.sizeBytes);
	}

	return {
		evictEntries,
		freedBytes,
		skippedProtectedCount,
	};
}

const DEFAULT_UNKNOWN_RECORD_BYTES = 1024;

function measureShallowFieldBytes(value: unknown, depth = 0): number {
	if (value === null || value === undefined) {
		return 0;
	}
	if (value instanceof Blob) {
		return value.size;
	}
	if (value instanceof ArrayBuffer) {
		return value.byteLength;
	}
	if (ArrayBuffer.isView(value)) {
		return value.byteLength;
	}
	if (typeof value === "string") {
		return value.length * 2;
	}
	if (typeof value === "number" || typeof value === "boolean") {
		return 8;
	}
	if (depth >= 1 || typeof value !== "object") {
		return 0;
	}
	let total = 0;
	const binaryKeys = ["data", "buffer", "blob", "bytes", "payload", "pixelData", "thumbnailWebpDataUrl", "ciphertext", "ciphertextBytes"];
	for (const key of binaryKeys) {
		const field = readRecordProp(value, key);
		if (field !== undefined) {
			total += measureShallowFieldBytes(field, depth + 1);
		}
	}
	return total;
}

function estimateRecordByteSize(record: unknown): number {
	if (record instanceof Blob) {
		return record.size;
	}
	if (record instanceof ArrayBuffer) {
		return record.byteLength;
	}
	if (ArrayBuffer.isView(record)) {
		return record.byteLength;
	}
	if (typeof record === "string") {
		return record.length * 2;
	}
	if (record && typeof record === "object") {
		const explicitSize = readRecordProp(record, "sizeBytes");
		if (typeof explicitSize === "number" && Number.isFinite(explicitSize) && explicitSize > 0) {
			return explicitSize;
		}
		const explicitByteLength = readRecordProp(record, "byteLength");
		if (typeof explicitByteLength === "number" && Number.isFinite(explicitByteLength) && explicitByteLength > 0) {
			return explicitByteLength;
		}
		const shallowBytes = measureShallowFieldBytes(record);
		if (shallowBytes > 0) {
			return shallowBytes;
		}
	}
	return DEFAULT_UNKNOWN_RECORD_BYTES;
}

function readRecordProp(obj: object, prop: string): unknown {
	if (prop in obj) {
		return Reflect.get(obj, prop);
	}
	return undefined;
}

function extractEntryMetadata(
	storeName: string,
	rawKey: IDBValidKey,
	record: unknown,
): CacheEvictionCandidate | null {
	const key = String(rawKey);
	let lastAccessedAtMs = 0;
	let isUnsyncedPending = false;
	let sizeBytes: number | null = null;

	if (record && typeof record === "object") {
		const syncStatus = readRecordProp(record, "syncStatus");
		if (typeof syncStatus === "string" && syncStatus !== "synced") {
			isUnsyncedPending = true;
		}
		const status = readRecordProp(record, "status");
		if (typeof status === "string" && (status === "pending" || status === "syncing")) {
			isUnsyncedPending = true;
		}
		const lastAccessed = readRecordProp(record, "lastAccessedAtMs");
		const cachedAtMs = readRecordProp(record, "cachedAtMs");
		const capturedAtMs = readRecordProp(record, "capturedAtMs");
		const cachedAt = readRecordProp(record, "cachedAt");
		const savedAt = readRecordProp(record, "savedAt");

		lastAccessedAtMs =
			typeof lastAccessed === "number"
				? lastAccessed
				: typeof cachedAtMs === "number"
					? cachedAtMs
					: typeof capturedAtMs === "number"
						? capturedAtMs
						: typeof cachedAt === "number"
							? cachedAt
							: typeof savedAt === "number"
								? savedAt
								: 0;

		const explicitSize = readRecordProp(record, "sizeBytes");
		if (typeof explicitSize === "number" && Number.isFinite(explicitSize) && explicitSize > 0) {
			sizeBytes = explicitSize;
		}
	}

	return {
		storeName,
		key,
		sizeBytes: sizeBytes ?? estimateRecordByteSize(record),
		lastAccessedAtMs,
		isUnsyncedPending,
	};
}

interface MediaBlobOwnershipIndex {
	readonly protectedBlobKeys: ReadonlySet<string>;
	readonly syncedBlobMeta: ReadonlyMap<string, { readonly sizeBytes: number; readonly lastAccessedAtMs: number }>;
	readonly scanFailed: boolean;
}

export interface QuotaScanCursorLike {
	readonly key: IDBValidKey;
	readonly value: unknown;
	continue(): void;
}

export interface QuotaScanRequestLike {
	onsuccess: (() => void) | null;
	onerror: (() => void) | null;
	readonly error: unknown;
	readonly result: QuotaScanCursorLike | null;
}

export interface QuotaScanDbLike {
	readonly objectStoreNames: { contains(name: string): boolean };
	transaction(
		storeName: string,
		mode: "readonly",
	): {
		objectStore(name: string): {
			openCursor(): QuotaScanRequestLike;
		};
	};
}

function asQuotaScanDb(db: IDBDatabase): QuotaScanDbLike {
	return {
		objectStoreNames: db.objectStoreNames,
		transaction: (storeName, mode) => {
			const tx = db.transaction(storeName, mode);
			return {
				objectStore: (name) => {
					const store = tx.objectStore(name);
					return {
						openCursor: () => {
							const req = store.openCursor();
							return {
								get onsuccess() {
									return req.onsuccess ? () => req.onsuccess?.call(req, new Event("success")) : null;
								},
								set onsuccess(handler: (() => void) | null) {
									req.onsuccess = handler ? () => handler() : null;
								},
								get onerror() {
									return req.onerror ? () => req.onerror?.call(req, new Event("error")) : null;
								},
								set onerror(handler: (() => void) | null) {
									req.onerror = handler ? () => handler() : null;
								},
								get error() {
									return req.error;
								},
								get result() {
									return req.result;
								},
							};
						},
					};
				},
			};
		},
	};
}

async function collectMediaBlobOwnershipIndex(db: QuotaScanDbLike): Promise<MediaBlobOwnershipIndex> {
	const protectedBlobKeys = new Set<string>();
	const syncedBlobMeta = new Map<string, { readonly sizeBytes: number; readonly lastAccessedAtMs: number }>();

	if (!db.objectStoreNames.contains(MEDIA_ITEMS_STORE_NAME)) {
		return { protectedBlobKeys, syncedBlobMeta, scanFailed: false };
	}

	try {
		await new Promise<void>((resolve, reject) => {
			const tx = db.transaction(MEDIA_ITEMS_STORE_NAME, "readonly");
			const store = tx.objectStore(MEDIA_ITEMS_STORE_NAME);
			const cursorReq = store.openCursor();
			cursorReq.onsuccess = () => {
				const cursor = cursorReq.result;
				if (!cursor) {
					resolve();
					return;
				}
				const record: unknown = cursor.value;
				if (record && typeof record === "object") {
					const blobKey = readRecordProp(record, "originalBlobKey");
					if (typeof blobKey === "string" && blobKey.length > 0) {
						const syncStatus = readRecordProp(record, "syncStatus");
						if (syncStatus === "synced") {
							const explicitSize = readRecordProp(record, "sizeBytes");
							const lastAccessed = readRecordProp(record, "lastAccessedAtMs");
							const capturedAtMs = readRecordProp(record, "capturedAtMs");
							syncedBlobMeta.set(blobKey, {
								sizeBytes:
									typeof explicitSize === "number" && Number.isFinite(explicitSize) && explicitSize > 0
										? explicitSize
										: 0,
								lastAccessedAtMs:
									typeof lastAccessed === "number"
										? lastAccessed
										: typeof capturedAtMs === "number"
											? capturedAtMs
											: 0,
							});
						} else {
							protectedBlobKeys.add(blobKey);
						}
					}
				}
				cursor.continue();
			};
			cursorReq.onerror = () => reject(cursorReq.error ?? new Error("Failed to scan media_items ownership"));
		});
		return { protectedBlobKeys, syncedBlobMeta, scanFailed: false };
	} catch (err: unknown) {
		logger.warn("[StorageQuotaGuard] Failed to index media_items ownership; skipping media_blobs eviction:", err);
		return { protectedBlobKeys, syncedBlobMeta, scanFailed: true };
	}
}

export async function listEvictableEntriesFromDb(
	db: QuotaScanDbLike,
): Promise<CacheEvictionCandidate[]> {
	const candidates: CacheEvictionCandidate[] = [];
	const mediaIndex = db.objectStoreNames.contains(MEDIA_BLOBS_STORE_NAME)
		? await collectMediaBlobOwnershipIndex(db)
		: null;

	for (const storeName of EVICTABLE_PREVIEW_CACHE_STORES) {
		if (isProtectedOfflineQueueTarget(storeName) || !db.objectStoreNames.contains(storeName)) {
			continue;
		}
		if (storeName === MEDIA_BLOBS_STORE_NAME && mediaIndex?.scanFailed) {
			continue;
		}
		try {
			const storeEntries = await new Promise<CacheEvictionCandidate[]>((resolve, reject) => {
				const collected: CacheEvictionCandidate[] = [];
				const tx = db.transaction(storeName, "readonly");
				const store = tx.objectStore(storeName);
				const cursorReq = store.openCursor();
				cursorReq.onsuccess = () => {
					const cursor = cursorReq.result;
					if (!cursor) {
						resolve(collected);
						return;
					}
					const key = String(cursor.key);
					if (storeName === MEDIA_BLOBS_STORE_NAME && mediaIndex) {
						if (mediaIndex.protectedBlobKeys.has(key)) {
							collected.push({
								storeName,
								key,
								sizeBytes: estimateRecordByteSize(cursor.value),
								lastAccessedAtMs: 0,
								isUnsyncedPending: true,
							});
							cursor.continue();
							return;
						}
						const syncedMeta = mediaIndex.syncedBlobMeta.get(key);
						if (syncedMeta) {
							collected.push({
								storeName,
								key,
								sizeBytes: syncedMeta.sizeBytes > 0 ? syncedMeta.sizeBytes : estimateRecordByteSize(cursor.value),
								lastAccessedAtMs: syncedMeta.lastAccessedAtMs,
								isUnsyncedPending: false,
							});
							cursor.continue();
							return;
						}
						if (key.startsWith("blob_")) {
							// Fail-safe: unindexed photo blob keys are never evicted silently.
							collected.push({
								storeName,
								key,
								sizeBytes: estimateRecordByteSize(cursor.value),
								lastAccessedAtMs: 0,
								isUnsyncedPending: true,
							});
							cursor.continue();
							return;
						}
					}
					const entry = extractEntryMetadata(storeName, cursor.key, cursor.value);
					if (entry) {
						collected.push(entry);
					}
					cursor.continue();
				};
				cursorReq.onerror = () => reject(cursorReq.error ?? new Error(`Failed to scan ${storeName}`));
			});
			candidates.push(...storeEntries);
		} catch (err: unknown) {
			logger.warn(`[StorageQuotaGuard] Skipping store ${storeName} during LRU scan:`, err);
		}
	}

	return candidates;
}

async function listEvictableEntriesFromClientDb(): Promise<CacheEvictionCandidate[]> {
	if (!isIndexedDbAvailable()) {
		return [];
	}

	const db = await openOfflineOutboxDb();
	return listEvictableEntriesFromDb(asQuotaScanDb(db));
}

async function deleteEvictedEntryFromClientDb(entry: CacheEvictionCandidate): Promise<void> {
	// Double-lock protection right before physical deletion
	if (
		entry.isUnsyncedPending === true ||
		isProtectedOfflineQueueTarget(entry.storeName) ||
		isProtectedOfflineQueueTarget(entry.key)
	) {
		throw new Error(`Refused to evict protected offline queue target: ${entry.storeName}/${entry.key}`);
	}
	if (!isIndexedDbAvailable()) {
		return;
	}
	const db = await openOfflineOutboxDb();
	if (!db.objectStoreNames.contains(entry.storeName)) {
		return;
	}
	if (entry.storeName === MEDIA_BLOBS_STORE_NAME && db.objectStoreNames.contains(MEDIA_ITEMS_STORE_NAME)) {
		const mediaIndex = await collectMediaBlobOwnershipIndex(asQuotaScanDb(db));
		if (
			mediaIndex.scanFailed ||
			mediaIndex.protectedBlobKeys.has(entry.key) ||
			(entry.key.startsWith("blob_") && !mediaIndex.syncedBlobMeta.has(entry.key))
		) {
			throw new Error(`Refused to evict protected media blob: ${entry.storeName}/${entry.key}`);
		}
	}
	await new Promise<void>((resolve, reject) => {
		const tx = db.transaction(entry.storeName, "readwrite");
		const store = tx.objectStore(entry.storeName);
		store.delete(entry.key);
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error ?? new Error(`Failed to delete cache key ${entry.key}`));
	});
}

/**
 * Executes the full storage persistence and quota-protection cycle:
 * 1. Requests persistent storage (best-effort, zero crashes).
 * 2. Evaluates `usage / quota`.
 * 3. If usage >= threshold (default 75%), evicts oldest non-protected preview/cache entries
 *    down to target ratio (default 60%), leaving all unsynced offline mutations untouched.
 */
export async function runStorageQuotaGuard(
	options?: StorageQuotaGuardOptions,
): Promise<StorageQuotaGuardReport> {
	const thresholdRatio = options?.thresholdRatio ?? DEFAULT_QUOTA_EVICTION_THRESHOLD_RATIO;
	const targetRatio = Math.min(thresholdRatio, options?.targetRatio ?? DEFAULT_QUOTA_TARGET_RATIO);

	const persistence: PersistenceRequestResult =
		options?.requestPersist === false
			? { supported: false, persisted: false, alreadyPersisted: false }
			: await requestPersistentOfflineStorage(options?.storageManager);

	const quota = await evaluateStorageQuota(options?.storageManager, thresholdRatio);

	if (!quota.evictionRequired) {
		return {
			persistence,
			quota,
			evictionTriggered: false,
			evictedCount: 0,
			freedBytes: 0,
			skippedProtectedCount: 0,
			evictedEntries: [],
		};
	}

	const targetBytes = Math.floor(quota.quotaBytes * targetRatio);
	const bytesToFree = Math.max(1, quota.usageBytes - targetBytes);

	const listEntries = options?.listEvictableEntries ?? listEvictableEntriesFromClientDb;
	const deleteEntry = options?.deleteEvictedEntry ?? deleteEvictedEntryFromClientDb;

	const rawCandidates = await listEntries();
	const plan = planLruCacheEviction(rawCandidates, bytesToFree);

	const evictedEntries: CacheEvictionCandidate[] = [];
	let actualFreedBytes = 0;

	for (const entry of plan.evictEntries) {
		if (
			entry.isUnsyncedPending === true ||
			isProtectedOfflineQueueTarget(entry.storeName) ||
			isProtectedOfflineQueueTarget(entry.key)
		) {
			continue;
		}
		try {
			await deleteEntry(entry);
			evictedEntries.push(entry);
			actualFreedBytes += Math.max(0, entry.sizeBytes);
		} catch (err: unknown) {
			logger.warn(
				`[StorageQuotaGuard] Failed to evict cache entry ${entry.storeName}/${entry.key}:`,
				err,
			);
		}
	}

	return {
		persistence,
		quota,
		evictionTriggered: true,
		evictedCount: evictedEntries.length,
		freedBytes: actualFreedBytes,
		skippedProtectedCount: plan.skippedProtectedCount,
		evictedEntries,
	};
}

let bootPersistenceRequested = false;

/**
 * Idempotent one-time bootstrap hook for offline startup (`prewarmOfflineCachesToRam`).
 */
export async function ensureOfflineStorageQuotaProtectionOnce(): Promise<StorageQuotaGuardReport | null> {
	if (bootPersistenceRequested) {
		return null;
	}
	bootPersistenceRequested = true;
	return await runStorageQuotaGuard();
}

export function resetStorageQuotaGuardBootFlagForTest(): void {
	bootPersistenceRequested = false;
}
