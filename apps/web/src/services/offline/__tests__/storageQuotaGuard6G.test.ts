import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	DEFAULT_QUOTA_EVICTION_THRESHOLD_RATIO,
	evaluateStorageQuota,
	isProtectedOfflineQueueTarget,
	planLruCacheEviction,
	requestPersistentOfflineStorage,
	runStorageQuotaGuard,
	type CacheEvictionCandidate,
	type StorageManagerLike,
} from "../storageQuotaGuard";
import {
	DICOM_LOCAL_SLICES_STORE_NAME,
	DRAFTS_STORE_NAME,
	LOCAL_STORAGE_MUTATIONS_KEY,
	MEDIA_BLOBS_STORE_NAME,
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
});
