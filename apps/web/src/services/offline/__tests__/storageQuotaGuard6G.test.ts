import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	DEFAULT_QUOTA_EVICTION_THRESHOLD_RATIO,
	evaluateStorageQuota,
	isProtectedOfflineQueueTarget,
	listEvictableEntriesFromDb,
	planLruCacheEviction,
	requestPersistentOfflineStorage,
	runStorageQuotaGuard,
	type CacheEvictionCandidate,
	type QuotaScanCursorLike,
	type QuotaScanDbLike,
	type QuotaScanRequestLike,
	type StorageManagerLike,
} from "../storageQuotaGuard";
import {
	DICOM_LOCAL_SLICES_STORE_NAME,
	DRAFTS_STORE_NAME,
	LOCAL_STORAGE_MUTATIONS_KEY,
	MEDIA_BLOBS_STORE_NAME,
	MEDIA_ITEMS_STORE_NAME,
	MUTATIONS_STORE_NAME,
	PENDING_VISIT_SAVES_STORE_NAME,
} from "../storage/constants";

describe("W21 StorageQuotaGuard (6G Persistence & Protected LRU Eviction)", () => {
	test("1. Requests navigator.storage.persist() and handles missing/JSDOM/Safari StorageManager without crashing", async () => {
		let persistCalls = 0;
		const grantManager: StorageManagerLike = {
			persisted: async () => false,
			persist: async () => {
				persistCalls++;
				return true;
			},
		};
		const granted = await requestPersistentOfflineStorage(grantManager);
		assert.equal(granted.supported, true);
		assert.equal(granted.persisted, true);
		assert.equal(granted.alreadyPersisted, false);
		assert.equal(persistCalls, 1);

		const alreadyPersisted = await requestPersistentOfflineStorage({
			persisted: async () => true,
			persist: async () => {
				throw new Error("should not be called when already persisted");
			},
		});
		assert.equal(alreadyPersisted.persisted, true);
		assert.equal(alreadyPersisted.alreadyPersisted, true);

		// Missing storage manager (Safari private / JSDOM) degrades cleanly
		const missing = await requestPersistentOfflineStorage(null);
		assert.equal(missing.supported, false);
		assert.equal(missing.persisted, false);

		// Throwing persist() degrades cleanly without crashing
		const throwing = await requestPersistentOfflineStorage({
			persist: async () => {
				throw new Error("SecurityError: storage denied");
			},
		});
		assert.equal(throwing.supported, false);
		assert.equal(throwing.persisted, false);
	});

	test("2. Evaluates usage/quota ratio and triggers eviction strictly at >= 75% threshold", async () => {
		const below = await evaluateStorageQuota({
			estimate: async () => ({ usage: 740_000_000, quota: 1_000_000_000 }),
		});
		assert.equal(below.supported, true);
		assert.equal(below.percentUsed, 74);
		assert.equal(below.thresholdRatio, DEFAULT_QUOTA_EVICTION_THRESHOLD_RATIO);
		assert.equal(below.evictionRequired, false);

		const atThreshold = await evaluateStorageQuota({
			estimate: async () => ({ usage: 750_000_000, quota: 1_000_000_000 }),
		});
		assert.equal(atThreshold.percentUsed, 75);
		assert.equal(atThreshold.evictionRequired, true);
	});

	test("3. LRU eviction cleans oldest preview/image caches at >75% and NEVER touches pending offline queue or drafts", async () => {
		const deletedKeys: string[] = [];

		const candidates: CacheEvictionCandidate[] = [
			// Protected queue & drafts — even with oldest timestamp (t=1), MUST NEVER BE EVICTED!
			{
				storeName: MUTATIONS_STORE_NAME,
				key: "mut_pending_patient_1",
				sizeBytes: 50_000_000,
				lastAccessedAtMs: 1,
			},
			{
				storeName: DRAFTS_STORE_NAME,
				key: "draft_visit_36",
				sizeBytes: 30_000_000,
				lastAccessedAtMs: 2,
			},
			{
				storeName: PENDING_VISIT_SAVES_STORE_NAME,
				key: "visit_unsynced_9",
				sizeBytes: 20_000_000,
				lastAccessedAtMs: 3,
			},
			{
				storeName: MEDIA_BLOBS_STORE_NAME,
				key: "media_unsynced_photo_1",
				sizeBytes: 40_000_000,
				lastAccessedAtMs: 4,
				isUnsyncedPending: true,
			},
			// Evictable heavy preview caches
			{
				storeName: DICOM_LOCAL_SLICES_STORE_NAME,
				key: "slice_oldest_1",
				sizeBytes: 120_000_000,
				lastAccessedAtMs: 100,
			},
			{
				storeName: MEDIA_BLOBS_STORE_NAME,
				key: "preview_second_oldest_2",
				sizeBytes: 100_000_000,
				lastAccessedAtMs: 200,
			},
			{
				storeName: MEDIA_BLOBS_STORE_NAME,
				key: "preview_recent_3",
				sizeBytes: 80_000_000,
				lastAccessedAtMs: 900,
			},
		];

		// 800MB / 1000MB (80%) -> target 600MB -> needs to free 200MB
		const report = await runStorageQuotaGuard({
			storageManager: {
				persisted: async () => false,
				persist: async () => true,
				estimate: async () => ({ usage: 800_000_000, quota: 1_000_000_000 }),
			},
			listEvictableEntries: async () => candidates,
			deleteEvictedEntry: async (entry) => {
				deletedKeys.push(`${entry.storeName}:${entry.key}`);
			},
		});

		assert.equal(report.persistence.persisted, true);
		assert.equal(report.evictionTriggered, true);
		assert.equal(report.skippedProtectedCount, 4);
		assert.equal(report.evictedCount, 2);
		assert.equal(report.freedBytes, 220_000_000);
		assert.deepEqual(deletedKeys, [
			`${DICOM_LOCAL_SLICES_STORE_NAME}:slice_oldest_1`,
			`${MEDIA_BLOBS_STORE_NAME}:preview_second_oldest_2`,
		]);

		// Verify recent preview was preserved because 220MB >= 200MB target
		assert.equal(deletedKeys.includes(`${MEDIA_BLOBS_STORE_NAME}:preview_recent_3`), false);

		// Verify queue target guard blocks all critical stores & keys
		assert.equal(isProtectedOfflineQueueTarget(MUTATIONS_STORE_NAME), true);
		assert.equal(isProtectedOfflineQueueTarget(DRAFTS_STORE_NAME), true);
		assert.equal(isProtectedOfflineQueueTarget(LOCAL_STORAGE_MUTATIONS_KEY), true);
		assert.equal(isProtectedOfflineQueueTarget("outbox_mutations"), true);
		assert.equal(isProtectedOfflineQueueTarget(DICOM_LOCAL_SLICES_STORE_NAME), false);
	});

	test("4. Pure planLruCacheEviction skips protected items even when only protected items exist", () => {
		const plan = planLruCacheEviction(
			[
				{
					storeName: MUTATIONS_STORE_NAME,
					key: "m1",
					sizeBytes: 5_000_000,
					lastAccessedAtMs: 10,
				},
				{
					storeName: "outbox",
					key: "m2",
					sizeBytes: 5_000_000,
					lastAccessedAtMs: 11,
				},
			],
			10_000_000,
		);
		assert.equal(plan.evictEntries.length, 0);
		assert.equal(plan.freedBytes, 0);
		assert.equal(plan.skippedProtectedCount, 2);
	});

	test("5. listEvictableEntriesFromDb NEVER evicts unsynced/failed/orphan raw media_blobs and never calls JSON.stringify", async () => {
		const stores = new Map<string, Map<string, unknown>>([
			[
				MEDIA_ITEMS_STORE_NAME,
				new Map<string, unknown>([
					[
						"m-pending",
						{
							mediaId: "m-pending",
							originalBlobKey: "blob_pending_1",
							syncStatus: "pending",
							sizeBytes: 90_000_000,
							capturedAtMs: 10,
						},
					],
					[
						"m-failed",
						{
							mediaId: "m-failed",
							originalBlobKey: "blob_failed_1",
							syncStatus: "failed",
							sizeBytes: 80_000_000,
							capturedAtMs: 20,
						},
					],
					[
						"m-synced-old",
						{
							mediaId: "m-synced-old",
							originalBlobKey: "blob_synced_old",
							syncStatus: "synced",
							sizeBytes: 150_000_000,
							capturedAtMs: 1000,
						},
					],
					[
						"m-synced-new",
						{
							mediaId: "m-synced-new",
							originalBlobKey: "blob_synced_new",
							syncStatus: "synced",
							sizeBytes: 150_000_000,
							capturedAtMs: 9000,
						},
					],
				]),
			],
			[
				MEDIA_BLOBS_STORE_NAME,
				new Map<string, unknown>([
					["blob_pending_1", new Uint8Array(1024)],
					["blob_failed_1", new Uint8Array(1024)],
					["blob_orphan_1", new Uint8Array(1024)],
					["blob_synced_old", new Uint8Array(1024)],
					["blob_synced_new", new Uint8Array(1024)],
					[
						"model_opg_v1",
						{
							cachedAtMs: 500,
							sizeBytes: 120_000_000,
							toJSON: () => {
								throw new Error("JSON.stringify MUST NOT be called on cached binary entries");
							},
						},
					],
				]),
			],
		]);

		const fakeDb: QuotaScanDbLike = {
			objectStoreNames: {
				contains: (name: string) => stores.has(name),
			},
			transaction: (storeName: string) => ({
				objectStore: () => ({
					openCursor: () => {
						const entries = Array.from(stores.get(storeName)?.entries() ?? []);
						let idx = 0;
						let currentResult: QuotaScanCursorLike | null = null;
						const req: QuotaScanRequestLike = {
							onsuccess: null,
							onerror: null,
							error: null,
							get result() {
								return currentResult;
							},
						};
						const emit = () => {
							queueMicrotask(() => {
								const entry = entries[idx];
								if (!entry) {
									currentResult = null;
								} else {
									const [key, value] = entry;
									idx += 1;
									currentResult = { key, value, continue: emit };
								}
								req.onsuccess?.();
							});
						};
						emit();
						return req;
					},
				}),
			}),
		};

		const deletedKeys: string[] = [];
		const report = await runStorageQuotaGuard({
			requestPersist: false,
			storageManager: {
				estimate: async () => ({ usage: 850_000_000, quota: 1_000_000_000 }),
			},
			listEvictableEntries: () => listEvictableEntriesFromDb(fakeDb),
			deleteEvictedEntry: async (entry) => {
				deletedKeys.push(`${entry.storeName}:${entry.key}`);
			},
		});

		assert.equal(report.evictionTriggered, true);
		assert.deepEqual(deletedKeys, [
			`${MEDIA_BLOBS_STORE_NAME}:model_opg_v1`,
			`${MEDIA_BLOBS_STORE_NAME}:blob_synced_old`,
		]);
		assert.equal(deletedKeys.includes(`${MEDIA_BLOBS_STORE_NAME}:blob_pending_1`), false);
		assert.equal(deletedKeys.includes(`${MEDIA_BLOBS_STORE_NAME}:blob_failed_1`), false);
		assert.equal(deletedKeys.includes(`${MEDIA_BLOBS_STORE_NAME}:blob_orphan_1`), false);
		assert.equal(deletedKeys.includes(`${MEDIA_BLOBS_STORE_NAME}:blob_synced_new`), false);
	});
});
