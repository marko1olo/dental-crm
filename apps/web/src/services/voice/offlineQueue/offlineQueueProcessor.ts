/**
 * offlineQueueProcessor.ts — Процессор фоновой синхронизации записей очереди
 */

import { generateUuidV7 } from "@dental/shared/sync/hashing";
import { UNSCOPED_OFFLINE_ORG_SCOPE } from "../../../lib/offlineOrgScopeConstants";
import type { PendingTranscriptionRecord, VoiceOfflineQueueOptions, OfflineTranscriptionStatus } from "./types";
import { formatRestoredDictationsBadge } from "./badgeFormatter";
import { executeDefaultSyncHandler } from "./offlineQueueNetworkSync";
import type { StorageDriver } from "./storageDriverInterface";

export async function processPendingQueue(
	storage: StorageDriver,
	options: VoiceOfflineQueueOptions,
	updateStatus: (id: string, status: OfflineTranscriptionStatus, extra?: { retryCount?: number; lastError?: string | null }) => Promise<void>,
	organizationId?: string | null,
): Promise<PendingTranscriptionRecord[]> {
	const maxRetries = options.maxRetries ?? 5;
	const rawOrgId = typeof organizationId === "string" ? organizationId.trim() : "";
	const scopedOrgId = rawOrgId.length > 0 && rawOrgId !== UNSCOPED_OFFLINE_ORG_SCOPE ? rawOrgId : null;
	if (options.requireOrganizationId !== false && scopedOrgId === null) {
		return [];
	}
	const all = await storage.getAll();
	const pendingList = all.filter((r) => {
		if (r.status !== "pending" && r.status !== "failed") return false;
		if (r.retryCount >= maxRetries) return false;
		if (scopedOrgId !== null) {
			const recOrg = typeof r.context?.organizationId === "string" ? r.context.organizationId.trim() : "";
			if (recOrg !== scopedOrgId) return false;
		}
		return true;
	});
	if (pendingList.length === 0) return [];

	const syncedRecords: PendingTranscriptionRecord[] = [];
	const total = pendingList.length;

	for (let i = 0; i < pendingList.length; i++) {
		const record = pendingList[i];
		if (!record) continue;

		options.onSyncProgress?.(i + 1, total, record);
		let workingRecord = record;
		if (!workingRecord.idempotencyKey?.trim()) {
			workingRecord = { ...workingRecord, idempotencyKey: generateUuidV7() };
			await storage.put(workingRecord);
		}
		await updateStatus(workingRecord.id, "syncing");

		try {
			const syncResult = options.syncHandler
				? await options.syncHandler(workingRecord)
				: await executeDefaultSyncHandler(workingRecord, options.syncEndpoint, {
						onPersistIdempotencyKey: async (generatedKey) => {
							workingRecord = { ...workingRecord, idempotencyKey: generatedKey };
							await storage.put(workingRecord);
						},
					});

			if (syncResult.success) {
				const syncedRec: PendingTranscriptionRecord = {
					...workingRecord,
					status: "synced",
					syncedAt: Date.now(),
					lastError: null,
					rawText: syncResult.text || workingRecord.rawText,
				};
				await storage.put(syncedRec);
				syncedRecords.push(syncedRec);
			} else {
				const nextRetry = workingRecord.retryCount + 1;
				const nextStatus: OfflineTranscriptionStatus = nextRetry >= maxRetries ? "failed" : "pending";
				const errorMsg = syncResult.error || "Неизвестная ошибка синхронизации";
				await updateStatus(workingRecord.id, nextStatus, { retryCount: nextRetry, lastError: errorMsg });
				options.onSyncError?.(workingRecord, errorMsg);
			}
		} catch (err) {
			const errorObj = err instanceof Error ? err : new Error(String(err));
			const nextRetry = workingRecord.retryCount + 1;
			const nextStatus: OfflineTranscriptionStatus = nextRetry >= maxRetries ? "failed" : "pending";
			await updateStatus(workingRecord.id, nextStatus, { retryCount: nextRetry, lastError: errorObj.message });
			options.onSyncError?.(workingRecord, errorObj);
		}
	}

	if (syncedRecords.length > 0) {
		const badgeMsg = formatRestoredDictationsBadge(syncedRecords.length);
		options.onSyncSuccess?.(syncedRecords.length, syncedRecords);
		options.onBadgeMessage?.(badgeMsg);
	}

	const allRemaining = await storage.getAll();
	options.onQueueChange?.(allRemaining);
	return syncedRecords;
}
