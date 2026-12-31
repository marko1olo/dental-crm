import {
	TempIdChainCoordinator,
	type TempIdLinkedMutation,
	extractTempIdReferences,
	isTempOfflineId,
	rewriteTempIdsDeep,
} from "@dental/shared";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { logger } from "../../../utils/logger";
import {
	cachePatientCard,
	deleteCachedPatientCard,
	deletePatientClinicalCache,
	getCachedPatientCard,
	getPatientClinicalCache,
	savePatientClinicalCache,
} from "../storage/idbClinicalCache";
import { resolveActiveOfflineOrgScope } from "../storage/constants";
import {
	clearSyncedOfflineMutations,
	getPendingOfflineMutations,
	quarantineOfflineMutations,
	rewriteTempIdsInPendingMutations,
} from "./syncStorageBridge";
import { getOrCreateClientId } from "./syncMetricsTracker";
import { mapToSyncAction, mapToSyncEntityKind } from "./syncConflictResolver";
import { processBatchWithRetry } from "./syncBatchProcessor";
import type { OfflineMutation, SyncBatchDrainOptions, SyncBatchDrainResult } from "../types";

function hasAnyTempOfflineId(mutations: readonly OfflineMutation[]): boolean {
	for (const mut of mutations) {
		if (isTempOfflineId(mut.entityId)) return true;
		if (Array.isArray(mut.dependsOnTempIds) && mut.dependsOnTempIds.some(isTempOfflineId)) {
			return true;
		}
		if (isPlainRecord(mut.payload) && extractTempIdReferences(mut.payload).length > 0) {
			return true;
		}
	}
	return false;
}

function toTempChainAction(action: OfflineMutation["action"]): TempIdLinkedMutation["action"] {
	const mapped = mapToSyncAction(action);
	return mapped;
}

function toTempLinkedMutation(mut: OfflineMutation): TempIdLinkedMutation {
	const payload = isPlainRecord(mut.payload) ? mut.payload : { value: mut.payload };
	const createdTempId =
		(mut.action === "create" || mut.action === "upsert") && isTempOfflineId(mut.entityId)
			? mut.entityId
			: undefined;
	return {
		mutationId: mut.mutationId,
		entityKind: mapToSyncEntityKind(mut.entityType),
		entityId: mut.entityId,
		action: toTempChainAction(mut.action),
		payload,
		...(createdTempId !== undefined ? { createdTempId } : {}),
		...(Array.isArray(mut.dependsOnTempIds) ? { dependsOnTempIds: mut.dependsOnTempIds } : {}),
	};
}

async function migrateLocalCacheTempId(
	entityKind: string,
	tempId: string,
	realServerId: string,
): Promise<void> {
	try {
		if (entityKind === "patient") {
			const cachedCard = await getCachedPatientCard(tempId);
			if (cachedCard) {
				await cachePatientCard({
					patientId: realServerId,
					organizationId: cachedCard.organizationId,
					personalInfo: cachedCard.personalInfo,
					card043: cachedCard.card043,
					odontogram: cachedCard.odontogram,
				});
				await deleteCachedPatientCard(tempId);
			}
		}
		const oldCacheKey = `${entityKind}_${tempId}`;
		const existingRec = await getPatientClinicalCache(oldCacheKey);
		if (existingRec !== null) {
			const replacementMap = new Map<string, string>([[tempId, realServerId]]);
			const rewrittenData = isPlainRecord(existingRec)
				? rewriteTempIdsDeep(existingRec, replacementMap)
				: existingRec;
			await savePatientClinicalCache(
				`${entityKind}_${realServerId}`,
				entityKind,
				realServerId,
				rewrittenData,
			);
			await deletePatientClinicalCache(oldCacheKey);
		}
	} catch (cacheErr: unknown) {
		logger.warn(`[OfflineSync] TempId local cache migration skipped (${tempId} -> ${realServerId}):`, cacheErr);
	}
}

function mergeBatchResult(target: SyncBatchDrainResult, batchResult: SyncBatchDrainResult): void {
	target.processedCount += batchResult.processedCount;
	target.appliedCount += batchResult.appliedCount;
	target.duplicateCount += batchResult.duplicateCount;
	target.mergedCount += batchResult.mergedCount;
	target.rejectedCount += batchResult.rejectedCount;
	target.quarantinedCount = (target.quarantinedCount ?? 0) + (batchResult.quarantinedCount ?? 0);
	target.failedCount += batchResult.failedCount;
	if (batchResult.authRequired) {
		target.authRequired = true;
	}
	target.conflicts.push(...batchResult.conflicts);
	target.errors.push(...batchResult.errors);
	if (batchResult.serverTime) target.serverTime = batchResult.serverTime;
	if (batchResult.resolvedTempIds) {
		target.resolvedTempIds = {
			...(target.resolvedTempIds ?? {}),
			...batchResult.resolvedTempIds,
		};
	}
}

export async function executeDrainOutbox(
	options: SyncBatchDrainOptions,
	emit: (type: "progress" | "complete" | "conflict" | "error" | "slow_drain", data: unknown) => void,
): Promise<SyncBatchDrainResult> {
	const {
		batchSize = 25, maxRetries = 3, baseBackoffMs = 400, maxBackoffMs = 8000,
		jitter = true, organizationId, gatewayUrl = "/api/sync/gateway", headers = {},
		fetchImpl = typeof fetch !== "undefined" ? fetch : undefined,
		ignoreRetrySchedule = false,
		signal,
	} = options;
	const mergedHeaders = {
		...denteClinicalMutationHeaders(),
		...headers,
	};

	const totalResult: SyncBatchDrainResult = {
		processedCount: 0,
		appliedCount: 0,
		duplicateCount: 0,
		mergedCount: 0,
		rejectedCount: 0,
		quarantinedCount: 0,
		failedCount: 0,
		conflicts: [],
		errors: [],
		resolvedTempIds: {},
	};

	const MAX_FAILED_MUTATION_RETRIES = 10;
	const effectiveOrganizationId =
		organizationId === undefined ? resolveActiveOfflineOrgScope() : organizationId;
	const rawPending = await getPendingOfflineMutations({ organizationId: effectiveOrganizationId });
	if (rawPending.length === 0) return totalResult;

	const nowMs = Date.now();
	const exhaustList: OfflineMutation[] = [];
	const pending: OfflineMutation[] = [];
	for (const mut of rawPending) {
		if (mut.status === "failed" && (mut.retryCount || 0) >= MAX_FAILED_MUTATION_RETRIES) {
			exhaustList.push(mut);
			continue;
		}
		if (
			!ignoreRetrySchedule &&
			mut.status === "failed" &&
			typeof mut.nextRetryAtMs === "number" &&
			mut.nextRetryAtMs > nowMs
		) {
			continue;
		}
		pending.push(mut);
	}
	if (exhaustList.length > 0) {
		const exhaustReason = "Превышено максимальное число попыток отправки — требуется проверка";
		await quarantineOfflineMutations(
			exhaustList.map((m) => ({ mutationId: m.mutationId, reason: exhaustReason })),
		);
		for (const m of exhaustList) {
			totalResult.rejectedCount++;
			totalResult.quarantinedCount = (totalResult.quarantinedCount ?? 0) + 1;
			totalResult.errors.push({ mutationId: m.mutationId, error: exhaustReason });
		}
	}
	if (pending.length === 0) return totalResult;

	const clientId = getOrCreateClientId();

	if (!hasAnyTempOfflineId(pending)) {
		for (let i = 0; i < pending.length; i += batchSize) {
			const batch = pending.slice(i, i + batchSize);
			const batchResult = await processBatchWithRetry({
				batch, clientId, gatewayUrl, headers: mergedHeaders, maxRetries, baseBackoffMs, maxBackoffMs, jitter, fetchImpl, signal, emit,
			});
			mergeBatchResult(totalResult, batchResult);
			emit("progress", { processed: totalResult.processedCount, total: pending.length, batchResult });
			if (batchResult.authRequired) {
				break;
			}
		}

		await clearSyncedOfflineMutations(effectiveOrganizationId);
		emit("complete", totalResult);
		return totalResult;
	}

	// Sequential topological TempIdChainCoordinator drain for offline dependency chains
	const originalById = new Map<string, OfflineMutation>(
		pending.map((m) => [m.mutationId, m]),
	);
	let candidates = pending.map(toTempLinkedMutation);
	let init = TempIdChainCoordinator.create(candidates);

	if (!init.ok) {
		const cycleSet = new Set(init.cycleMutationIds);
		const cycleReason = `TEMP_ID_DEPENDENCY_CYCLE: cyclic temp references (${init.cycleTempIds.join(", ") || "unknown"})`;
		await quarantineOfflineMutations(
			init.cycleMutationIds.map((mutationId) => ({
				mutationId,
				reason: cycleReason,
			})),
		);
		for (const mutId of init.cycleMutationIds) {
			totalResult.rejectedCount++;
			totalResult.quarantinedCount = (totalResult.quarantinedCount ?? 0) + 1;
			totalResult.errors.push({ mutationId: mutId, error: cycleReason });
		}
		emit("error", { error: cycleReason, cycleMutationIds: init.cycleMutationIds });
		candidates = candidates.filter((c) => !cycleSet.has(c.mutationId));
		init = TempIdChainCoordinator.create(candidates);
	}

	if (init.ok) {
		const coordinator = init.coordinator;
		while (true) {
			const nextLinked = coordinator.nextReadyMutation();
			if (!nextLinked) break;

			const baseMut = originalById.get(nextLinked.mutationId);
			if (!baseMut) {
				coordinator.markQuarantined(nextLinked.mutationId, "Missing mutation envelope");
				continue;
			}

			const mutToSend: OfflineMutation = {
				...baseMut,
				entityId: nextLinked.entityId,
				payload: nextLinked.payload,
				...(nextLinked.dependsOnTempIds
					? { dependsOnTempIds: [...nextLinked.dependsOnTempIds] }
					: {}),
			};

			const batchResult = await processBatchWithRetry({
				batch: [mutToSend],
				clientId,
				gatewayUrl,
				headers: mergedHeaders,
				maxRetries,
				baseBackoffMs,
				maxBackoffMs,
				jitter,
				fetchImpl,
				signal,
				emit,
			});

			mergeBatchResult(totalResult, batchResult);
			if (batchResult.authRequired) {
				emit("progress", {
					processed: totalResult.processedCount,
					total: pending.length,
					batchResult,
				});
				break;
			}

			const succeededCount =
				batchResult.appliedCount + batchResult.duplicateCount + batchResult.mergedCount;
			if (succeededCount > 0) {
				const producedTemp =
					nextLinked.createdTempId ??
					(isTempOfflineId(nextLinked.entityId) ? nextLinked.entityId : undefined);
				const resolvedServerId =
					(producedTemp ? batchResult.resolvedTempIds?.[producedTemp] : undefined) ??
					(!isTempOfflineId(nextLinked.entityId) ? nextLinked.entityId : undefined);

				const rewrittenIds = coordinator.markResolved(
					nextLinked.mutationId,
					resolvedServerId,
				);

				if (producedTemp && resolvedServerId && !isTempOfflineId(resolvedServerId)) {
					const diffMap = new Map<string, string>([[producedTemp, resolvedServerId]]);
					await rewriteTempIdsInPendingMutations(diffMap);
					await migrateLocalCacheTempId(nextLinked.entityKind, producedTemp, resolvedServerId);

					// Keep in-memory lookup synchronized with coordinator snapshot
					const snapshotById = new Map(
						coordinator.getSnapshot().map((snap) => [snap.mutationId, snap]),
					);
					for (const childId of rewrittenIds) {
						const updatedSnap = snapshotById.get(childId);
						const existing = originalById.get(childId);
						if (updatedSnap && existing) {
							originalById.set(childId, {
								...existing,
								entityId: updatedSnap.entityId,
								payload: updatedSnap.payload,
								...(updatedSnap.dependsOnTempIds
									? { dependsOnTempIds: [...updatedSnap.dependsOnTempIds] }
									: {}),
							});
						}
					}
				}
			} else if ((batchResult.quarantinedCount ?? 0) > 0 || batchResult.rejectedCount > 0) {
				const errReason =
					batchResult.errors[0]?.error || "Parent offline mutation quarantined";
				const blockedIds = coordinator.markQuarantined(nextLinked.mutationId, errReason);
				if (blockedIds.length > 0) {
					const producedTemp =
						nextLinked.createdTempId ??
						(isTempOfflineId(nextLinked.entityId) ? nextLinked.entityId : undefined);
					await quarantineOfflineMutations(
						blockedIds.map((blockedId) => ({
							mutationId: blockedId,
							reason: `Заблокировано из-за карантина родительской записи: ${errReason}`,
							blockedByMutationId: nextLinked.mutationId,
							blockedByTempId: producedTemp,
						})),
					);
					for (const blockedId of blockedIds) {
						totalResult.rejectedCount++;
						totalResult.quarantinedCount = (totalResult.quarantinedCount ?? 0) + 1;
						totalResult.errors.push({
							mutationId: blockedId,
							error: `Blocked by parent quarantine (${nextLinked.mutationId}): ${errReason}`,
						});
					}
				}
			} else {
				// Transient 5xx/network failure: hold parent & dependent children in queue for next retry
				// (use local coordinator isolation only; IDB retains parent="failed" & children="pending")
				coordinator.markQuarantined(
					nextLinked.mutationId,
					batchResult.errors[0]?.error || "Transient sync failure",
				);
			}

			emit("progress", {
				processed: totalResult.processedCount,
				total: pending.length,
				batchResult,
			});
		}
	}

	await clearSyncedOfflineMutations(effectiveOrganizationId);

	emit("complete", totalResult);
	return totalResult;
}
