import {
	type MutationVector,
	type SyncMutationEnvelope,
	type SyncMutationResult,
	type SyncPushBatchRequest,
	isValidUuid,
	parseIdempotencyKey,
	parseStrictInteger,
	syncMutationEntityKindSchema,
} from "@dental/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { type TenantDb, withTenantReadCtx } from "../../../db/rls.js";
import { escapeLikePattern } from "../../../lib/sqlLike.js";
import {
	type SyncChangeLogEntityKind,
	type SyncChangeLogOp,
	type SystemBackgroundJob,
	syncChangeLog,
	syncDeviceWatermarks,
	syncEntityVectors,
	syncIdempotencyRecords,
	syncTombstones,
	systemBackgroundJobs,
} from "../../../db/schema.js";
import { TaskQueueService } from "../../tasks/TaskQueueService.js";
import type { SyncQueueItem, SyncQueueStats } from "./types.js";

export const SYNC_QUEUE_NAME = "sync";

export interface OrganizationSyncQueueHealth {
	organizationId: string;
	memoryBuffer: SyncQueueStats;
	persistentJobs: {
		pending: number;
		processing: number;
		completed: number;
		failed: number;
		deadLetter: number;
		total: number;
	};
	recentIdempotencyRecordsCount: number;
	activeEntityVectorsCount: number;
	serverTime: string;
}

export interface ReplaySyncJobResult {
	success: boolean;
	job: SystemBackgroundJob;
	message: string;
}

/**
 * Manages idempotent transaction logs, vector clocks, and offline queue buffer.
 */
export class SyncQueueManager {
	private static offlineQueue: SyncQueueItem[] = [];

	/**
	 * Ensures database tables for synchronization and vector clocks exist.
	 * Schema DDL is managed canonically via Postgres migrations (drizzle).
	 */
	public static async ensureSyncTablesExist(): Promise<void> {
		// Schema DDL is maintained strictly via Postgres migrations
	}

	/**
	 * Checks whether an idempotency key was previously processed for this organization.
	 */
	public static async checkIdempotency(params: {
		tx: TenantDb;
		organizationId: string;
		mutation: SyncMutationEnvelope;
		calculatedHash: string;
		nowIso: string;
	}): Promise<SyncMutationResult | null> {
		const { tx, organizationId, mutation, calculatedHash, nowIso } = params;

		const parsedKey = parseIdempotencyKey(mutation.idempotencyKey);
		const candidateKeys = Array.from(
			new Set([
				mutation.idempotencyKey,
				parsedKey.uuid,
				`${parsedKey.uuid}#${calculatedHash}`,
			]),
		);

		let [existingIdempotency] = await tx
			.select()
			.from(syncIdempotencyRecords)
			.where(
				and(
					eq(syncIdempotencyRecords.organizationId, organizationId),
					inArray(syncIdempotencyRecords.idempotencyKey, candidateKeys),
				),
			)
			.limit(1);

		// Also catch raw UUIDv7 prefix collision when previous key was stored as `${uuid}#${oldHash}`.
		// Strictly guard with isValidUuid and escape SQL LIKE wildcards so keys like `%#x` cannot match foreign keys.
		if (!existingIdempotency && parsedKey.uuid && isValidUuid(parsedKey.uuid)) {
			const escapedPrefix = escapeLikePattern(parsedKey.uuid);
			const prefixMatches = await tx
				.select()
				.from(syncIdempotencyRecords)
				.where(
					and(
						eq(syncIdempotencyRecords.organizationId, organizationId),
						sql`${syncIdempotencyRecords.idempotencyKey} LIKE ${`${escapedPrefix}#%`} ESCAPE '\\'`,
					),
				)
				.limit(1);
			existingIdempotency = prefixMatches[0];
		}

		if (!existingIdempotency) {
			return null;
		}

		// If key was used with a DIFFERENT payload hash, reject as conflict
		if (existingIdempotency.payloadHash !== calculatedHash) {
			return {
				mutationId: mutation.mutationId,
				idempotencyKey: mutation.idempotencyKey,
				status: "rejected",
				entityKind: mutation.entityKind,
				entityId: mutation.entityId,
				appliedAt: nowIso,
				error: "Idempotency-Key collision: same key was previously processed with different payload",
			};
		}

		// Replayed quarantined mutation: return persisted quarantine outcome instead of false "duplicate"
		// so clients stop infinite retry loops while retaining visibility of the quarantine reason.
		if (existingIdempotency.action === "quarantined") {
			const cached = existingIdempotency.responseJson;
			const cachedReason =
				cached && typeof cached.quarantineReasonCode === "string"
					? cached.quarantineReasonCode
					: undefined;
			const cachedError =
				cached && typeof cached.error === "string"
					? cached.error
					: "Mutation was previously quarantined";
			return {
				mutationId: mutation.mutationId,
				idempotencyKey: mutation.idempotencyKey,
				status: "quarantined",
				entityKind: mutation.entityKind,
				entityId: mutation.entityId,
				appliedAt: existingIdempotency.createdAt.toISOString(),
				...(cachedReason !== undefined ? { quarantineReasonCode: cachedReason } : {}),
				error: cachedError,
				...(cached ? { currentServerEntity: cached } : {}),
			};
		}

		// Exact duplicate: return cached response, guarantee zero double-execution / zero double-billing
		return {
			mutationId: mutation.mutationId,
			idempotencyKey: mutation.idempotencyKey,
			status: "duplicate",
			entityKind: mutation.entityKind,
			entityId: mutation.entityId,
			appliedAt: existingIdempotency.createdAt.toISOString(),
			currentServerEntity: existingIdempotency.responseJson ?? undefined,
		};
	}

	/**
	 * Persists an idempotency record. Handles race conditions via graceful duplicate fallback.
	 */
	public static async recordIdempotency(params: {
		tx: TenantDb;
		organizationId: string;
		mutation: SyncMutationEnvelope;
		calculatedHash: string;
		currentServerEntity?: Record<string, unknown> | undefined;
	}): Promise<SyncMutationResult | null> {
		const { tx, organizationId, mutation, calculatedHash, currentServerEntity } = params;

		// Use PostgreSQL ON CONFLICT DO NOTHING to prevent aborting transaction (25P02) on race condition
		const [inserted] = await tx
			.insert(syncIdempotencyRecords)
			.values({
				organizationId,
				idempotencyKey: mutation.idempotencyKey,
				payloadHash: calculatedHash,
				entityKind: mutation.entityKind,
				entityId: mutation.entityId,
				action: mutation.action,
				responseStatus: 200,
				responseJson: currentServerEntity ?? null,
				clientMutationVector: mutation.mutationVector ?? null,
			})
			.onConflictDoNothing({
				target: [syncIdempotencyRecords.organizationId, syncIdempotencyRecords.idempotencyKey],
			})
			.returning();

		if (inserted) {
			return null;
		}

		// Concurrent race: Another worker inserted the same idempotency key simultaneously.
		// Query the existing record safely without transaction abort.
		const [raceRecord] = await tx
			.select()
			.from(syncIdempotencyRecords)
			.where(
				and(
					eq(syncIdempotencyRecords.organizationId, organizationId),
					eq(syncIdempotencyRecords.idempotencyKey, mutation.idempotencyKey),
				),
			)
			.limit(1);

		if (raceRecord) {
			return {
				mutationId: mutation.mutationId,
				idempotencyKey: mutation.idempotencyKey,
				status: "duplicate",
				entityKind: mutation.entityKind,
				entityId: mutation.entityId,
				appliedAt: raceRecord.createdAt.toISOString(),
				currentServerEntity: raceRecord.responseJson ?? undefined,
			};
		}

		return null;
	}

	/**
	 * Persists a quarantined mutation outcome in `sync_idempotency_records` so repeated client retries
	 * with the same key return the stored quarantine reason immediately without looping forever.
	 */
	public static async recordQuarantineIdempotency(params: {
		tx: TenantDb;
		organizationId: string;
		mutation: SyncMutationEnvelope;
		calculatedHash: string;
		quarantineReasonCode?: string | undefined;
		errorMessage: string;
		responseEntityId?: string | undefined;
	}): Promise<void> {
		const {
			tx,
			organizationId,
			mutation,
			calculatedHash,
			quarantineReasonCode,
			errorMessage,
			responseEntityId,
		} = params;
		const resolvedEntityId = responseEntityId ?? mutation.entityId;
		await tx
			.insert(syncIdempotencyRecords)
			.values({
				organizationId,
				idempotencyKey: mutation.idempotencyKey,
				payloadHash: calculatedHash,
				entityKind: mutation.entityKind,
				entityId: resolvedEntityId,
				action: "quarantined",
				responseStatus: 422,
				responseJson: {
					id: resolvedEntityId,
					status: "quarantined",
					entityKind: mutation.entityKind,
					entityId: resolvedEntityId,
					...(quarantineReasonCode !== undefined ? { quarantineReasonCode } : {}),
					error: errorMessage,
				},
				clientMutationVector: mutation.mutationVector ?? null,
			})
			.onConflictDoNothing({
				target: [syncIdempotencyRecords.organizationId, syncIdempotencyRecords.idempotencyKey],
			});
	}

	/**
	 * Persists or updates the vector clock for an entity.
	 */
	public static async upsertEntityVector(
		tx: TenantDb,
		organizationId: string,
		entityKind: SyncMutationEnvelope["entityKind"],
		entityId: string,
		vector: MutationVector,
		lastMutationId?: string,
	): Promise<void> {
		const [existing] = await tx
			.select()
			.from(syncEntityVectors)
			.where(
				and(
					eq(syncEntityVectors.organizationId, organizationId),
					eq(syncEntityVectors.entityKind, entityKind),
					eq(syncEntityVectors.entityId, entityId),
				),
			)
			.limit(1);

		if (existing) {
			await tx
				.update(syncEntityVectors)
				.set({
					vectorJson: vector,
					currentVersion: (existing.currentVersion ?? 1) + 1,
					rowVersion: (existing.rowVersion ?? 1) + 1,
					lastMutationId: lastMutationId ?? existing.lastMutationId,
					updatedAt: new Date(),
				})
				.where(eq(syncEntityVectors.id, existing.id));
		} else {
			await tx.insert(syncEntityVectors).values({
				organizationId,
				entityKind,
				entityId,
				currentVersion: 1,
				vectorJson: vector,
				lastMutationId,
			});
		}
	}

	/**
	 * Records or refreshes a deletion tombstone for offline catch-up sync (`pullChanges`).
	 */
	public static async recordEntityTombstone(params: {
		tx: TenantDb;
		organizationId: string;
		clinicId?: string | null | undefined;
		entityKind: SyncMutationEnvelope["entityKind"];
		entityId: string;
		hlcTs?: string | null | undefined;
		seqId?: bigint | null | undefined;
		deletedByUserId?: string | null | undefined;
		reason?: string | null | undefined;
	}): Promise<{ id: string; deletedAt: Date; seqId: number | null }> {
		const { tx, organizationId, clinicId, entityKind, entityId, hlcTs, seqId, deletedByUserId, reason } = params;
		const now = new Date();
		const [row] = await tx
			.insert(syncTombstones)
			.values({
				organizationId,
				clinicId: clinicId ?? null,
				entityKind,
				entityId,
				hlcTs: hlcTs ?? now.toISOString(),
				seqId: seqId ?? null,
				deletedAt: now,
				deletedByUserId: deletedByUserId ?? null,
				reason: reason ?? null,
			})
			.onConflictDoUpdate({
				target: [
					syncTombstones.organizationId,
					syncTombstones.entityKind,
					syncTombstones.entityId,
				],
				set: {
					clinicId: clinicId ?? null,
					hlcTs: hlcTs ?? now.toISOString(),
					seqId: seqId ?? null,
					deletedAt: now,
					deletedByUserId: deletedByUserId ?? null,
					reason: reason ?? null,
				},
			})
			.returning({
				id: syncTombstones.id,
				deletedAt: syncTombstones.deletedAt,
				seqId: syncTombstones.seqId,
			});

		return {
			id: row?.id ?? "",
			deletedAt: row?.deletedAt ?? now,
			seqId: row?.seqId !== null && row?.seqId !== undefined ? Number(row.seqId) : null,
		};
	}

	/**
	 * Checks whether an entity (or parent patient for profile mutations) has an active deletion tombstone.
	 * Prevents silent resurrection of deleted/archived patients or clinical records on offline reconnect.
	 */
	public static async findActiveTombstone(params: {
		tx: TenantDb;
		organizationId: string;
		entityKind: SyncMutationEnvelope["entityKind"] | string;
		entityId: string;
	}): Promise<{ entityKind: string; entityId: string; hlcTs: string | null; deletedAt: Date; reason: string | null } | null> {
		const { tx, organizationId, entityKind, entityId } = params;
		const normalizedKind =
			entityKind === "patient_administrative_profile" ? "patient" : entityKind;
		const parsedKind = syncMutationEntityKindSchema.safeParse(normalizedKind);
		if (!parsedKind.success) {
			return null;
		}
		const [tomb] = await tx
			.select({
				entityKind: syncTombstones.entityKind,
				entityId: syncTombstones.entityId,
				hlcTs: syncTombstones.hlcTs,
				deletedAt: syncTombstones.deletedAt,
				reason: syncTombstones.reason,
			})
			.from(syncTombstones)
			.where(
				and(
					eq(syncTombstones.organizationId, organizationId),
					eq(syncTombstones.entityKind, parsedKind.data),
					eq(syncTombstones.entityId, entityId),
				),
			)
			.limit(1);
		return tomb ?? null;
	}

	/**
	 * Checks entity tombstone and parent patient/visit tombstones (including composite
	 * `patientId:tooth` keys for `odontogram_state`), returning a canonical rejection
	 * envelope if any active tombstone is found.
	 */
	public static async findActiveTombstoneRejection(params: {
		tx: TenantDb;
		organizationId: string;
		entityKind: SyncMutationEnvelope["entityKind"] | string;
		entityId: string;
		payload?: Record<string, unknown> | null | undefined;
		patientId?: string | null | undefined;
		visitId?: string | null | undefined;
		responseEntityId?: string | undefined;
	}): Promise<{
		status: "rejected";
		entity: Record<string, unknown>;
		quarantineReasonCode: "ENTITY_DELETED_TOMBSTONE";
		error: string;
	} | null> {
		const { tx, organizationId, entityKind, entityId, payload } = params;
		const resolvedRespId = params.responseEntityId ?? entityId;

		const entityTombstone = await SyncQueueManager.findActiveTombstone({
			tx,
			organizationId,
			entityKind,
			entityId,
		});
		if (entityTombstone) {
			const message = `Tombstone guard: ${entityKind} ${entityId} was deleted on server and cannot be resurrected`;
			return {
				status: "rejected",
				quarantineReasonCode: "ENTITY_DELETED_TOMBSTONE",
				error: message,
				entity: {
					id: resolvedRespId,
					entityKind,
					errorCode: "ENTITY_DELETED_TOMBSTONE",
					tombstoneKind: entityTombstone.entityKind,
					tombstoneEntityId: entityTombstone.entityId,
					error: message,
				},
			};
		}

		let resolvedPatientId: string | null =
			typeof params.patientId === "string" && params.patientId.trim().length > 0
				? params.patientId.trim()
				: null;
		if (
			!resolvedPatientId &&
			payload &&
			typeof payload === "object" &&
			typeof payload.patientId === "string" &&
			payload.patientId.trim().length > 0
		) {
			resolvedPatientId = payload.patientId.trim();
		}
		if (
			!resolvedPatientId &&
			(entityKind === "odontogram_state" || entityKind === "tooth_state")
		) {
			const compositePrefix = entityId.split(":")[0]?.trim() ?? "";
			if (compositePrefix.length > 0) {
				resolvedPatientId = compositePrefix;
			}
		}

		if (
			entityKind !== "patient" &&
			entityKind !== "patient_administrative_profile" &&
			resolvedPatientId
		) {
			const patientTombstone = await SyncQueueManager.findActiveTombstone({
				tx,
				organizationId,
				entityKind: "patient",
				entityId: resolvedPatientId,
			});
			if (patientTombstone) {
				const message = `Tombstone guard: patient ${resolvedPatientId} was deleted on server; child mutation rejected`;
				return {
					status: "rejected",
					quarantineReasonCode: "ENTITY_DELETED_TOMBSTONE",
					error: message,
					entity: {
						id: resolvedRespId,
						entityKind,
						errorCode: "ENTITY_DELETED_TOMBSTONE",
						tombstoneKind: patientTombstone.entityKind,
						tombstoneEntityId: patientTombstone.entityId,
						error: message,
					},
				};
			}
		}

		let resolvedVisitId: string | null =
			typeof params.visitId === "string" && params.visitId.trim().length > 0
				? params.visitId.trim()
				: null;
		if (
			!resolvedVisitId &&
			payload &&
			typeof payload === "object" &&
			typeof payload.visitId === "string" &&
			payload.visitId.trim().length > 0
		) {
			resolvedVisitId = payload.visitId.trim();
		}
		if (
			entityKind !== "visit" &&
			resolvedVisitId
		) {
			const visitTombstone = await SyncQueueManager.findActiveTombstone({
				tx,
				organizationId,
				entityKind: "visit",
				entityId: resolvedVisitId,
			});
			if (visitTombstone) {
				const message = `Tombstone guard: visit ${resolvedVisitId} was deleted on server; child mutation rejected`;
				return {
					status: "rejected",
					quarantineReasonCode: "ENTITY_DELETED_TOMBSTONE",
					error: message,
					entity: {
						id: resolvedRespId,
						entityKind,
						errorCode: "ENTITY_DELETED_TOMBSTONE",
						tombstoneKind: visitTombstone.entityKind,
						tombstoneEntityId: visitTombstone.entityId,
						error: message,
					},
				};
			}
		}

		return null;
	}

	/**
	 * Explicitly appends an entry to `sync_change_log` inside the active tenant TX.
	 */
	public static async recordSyncChangeLog(params: {
		tx: TenantDb;
		organizationId: string;
		entityKind: SyncChangeLogEntityKind;
		entityId: string;
		op: SyncChangeLogOp;
	}): Promise<{ seqId: number }> {
		const { tx, organizationId, entityKind, entityId, op } = params;
		const [inserted] = await tx
			.insert(syncChangeLog)
			.values({
				organizationId,
				entityKind,
				entityId,
				op,
				changedAt: new Date(),
			})
			.returning({ seqId: syncChangeLog.seqId });
		return { seqId: Number(inserted?.seqId ?? 0) };
	}

	/**
	 * Records or advances a client device's sync watermark for HYB-05 safe retention pruning.
	 */
	public static async upsertDeviceWatermark(params: {
		tx: TenantDb;
		organizationId: string;
		clientId: string;
		clinicId?: string | null | undefined;
		lastSyncedSeqId: number | bigint;
	}): Promise<void> {
		const { tx, organizationId, clientId, clinicId } = params;
		const trimmedClientId = clientId.trim();
		if (trimmedClientId.length === 0) return;
		const seqBigInt =
			typeof params.lastSyncedSeqId === "bigint"
				? params.lastSyncedSeqId
				: BigInt(Math.max(0, Math.trunc(params.lastSyncedSeqId)));
		const now = new Date();

		await tx
			.insert(syncDeviceWatermarks)
			.values({
				organizationId,
				clinicId: clinicId ?? null,
				clientId: trimmedClientId,
				lastSyncedSeqId: seqBigInt,
				lastPullAt: now,
				rowVersion: 1,
				updatedAt: now,
			})
			.onConflictDoUpdate({
				target: [syncDeviceWatermarks.organizationId, syncDeviceWatermarks.clientId],
				set: {
					lastSyncedSeqId: sql`GREATEST(${syncDeviceWatermarks.lastSyncedSeqId}, ${seqBigInt})`,
					lastPullAt: now,
					rowVersion: sql`${syncDeviceWatermarks.rowVersion} + 1`,
					updatedAt: now,
				},
			});
	}

	/**
	 * Enqueues mutation into in-memory offline buffer for retry policies with bounded FIFO retention.
	 */
	public static enqueueOfflineMutation(item: SyncQueueItem): void {
		if (this.offlineQueue.length >= 1000) {
			this.offlineQueue.shift(); // Evict oldest entry to prevent memory exhaustion
		}
		this.offlineQueue.push(item);
	}

	/**
	 * Clears offline queue buffer for test isolation and cache lifecycle management.
	 */
	public static clearOfflineQueue(): void {
		this.offlineQueue = [];
	}

	/**
	 * Returns queue telemetry metrics for an organization.
	 */
	public static getQueueStats(organizationId: string): SyncQueueStats {
		const items = this.offlineQueue.filter((q) => q.organizationId === organizationId);
		const oldest = items[0]?.enqueuedAt;
		return {
			organizationId,
			pendingCount: items.filter((q) => q.retryCount === 0).length,
			processingCount: items.filter((q) => q.retryCount > 0 && q.retryCount < 5).length,
			deadLetterCount: items.filter((q) => q.retryCount >= 5).length,
			...(oldest !== undefined ? { oldestEnqueuedAt: oldest } : {}),
		};
	}

	/**
	 * Enqueues a synchronization batch into the persistent background task queue
	 * for asynchronous durable processing with SKIP LOCKED row locking.
	 */
	public static async enqueueSyncBatchTask(params: {
		organizationId: string;
		batch: SyncPushBatchRequest;
		authorUserId?: string | undefined;
		maxRetries?: number | undefined;
	}): Promise<SystemBackgroundJob> {
		const { organizationId, batch, authorUserId, maxRetries = 3 } = params;

		return await TaskQueueService.enqueue({
			organizationId,
			queueName: SYNC_QUEUE_NAME,
			taskName: "sync.process_push_batch",
			payload: {
				syncBatchId: batch.syncBatchId,
				clientId: batch.clientId,
				sentAt: batch.sentAt,
				mutationsCount: batch.mutations.length,
				authorUserId,
				batch,
			},
			maxRetries,
			scheduledFor: new Date(),
		});
	}

	/**
	 * Inspects comprehensive sync queue health for a specific tenant organization.
	 * Reuses caller-provided `tx` when invoked inside `defineTenantQuery` (zero nested PG pool checkouts).
	 */
	public static async getDetailedSyncQueueHealth(
		organizationId: string,
		existingTx?: TenantDb | undefined,
	): Promise<OrganizationSyncQueueHealth> {
		const memoryBuffer = this.getQueueStats(organizationId);

		const runInTx = async (tx: TenantDb): Promise<OrganizationSyncQueueHealth> => {
			const jobCounts = await tx
				.select({
					status: systemBackgroundJobs.status,
					count: sql<number>`count(*)::int`,
				})
				.from(systemBackgroundJobs)
				.where(
					and(
						eq(systemBackgroundJobs.organizationId, organizationId),
						eq(systemBackgroundJobs.queueName, SYNC_QUEUE_NAME),
					),
				)
				.groupBy(systemBackgroundJobs.status);

			const persistent = {
				pending: 0,
				processing: 0,
				completed: 0,
				failed: 0,
				deadLetter: 0,
				total: 0,
			};

			for (const row of jobCounts) {
				const c = parseStrictInteger(row.count, 10) ?? 0;
				persistent.total += c;
				if (row.status === "pending") persistent.pending += c;
				else if (row.status === "processing") persistent.processing += c;
				else if (row.status === "completed") persistent.completed += c;
				else if (row.status === "failed") persistent.failed += c;
				else if (row.status === "dead_letter") persistent.deadLetter += c;
			}

			const [idempotencyCountRow] = await tx
				.select({ count: sql<number>`count(*)::int` })
				.from(syncIdempotencyRecords)
				.where(eq(syncIdempotencyRecords.organizationId, organizationId));

			const [vectorCountRow] = await tx
				.select({ count: sql<number>`count(*)::int` })
				.from(syncEntityVectors)
				.where(eq(syncEntityVectors.organizationId, organizationId));

			return {
				organizationId,
				memoryBuffer,
				persistentJobs: persistent,
				recentIdempotencyRecordsCount: Number(idempotencyCountRow?.count ?? 0),
				activeEntityVectorsCount: Number(vectorCountRow?.count ?? 0),
				serverTime: new Date().toISOString(),
			};
		};

		if (existingTx) {
			return await runInTx(existingTx);
		}
		return await withTenantReadCtx(organizationId, runInTx);
	}

	/**
	 * Fetches dead-letter jobs for an organization to audit failures and unblock sync pipelines.
	 */
	public static async getDeadLetterSyncJobs(params: {
		organizationId: string;
		limit?: number | undefined;
		cursor?: string | undefined;
		tx?: TenantDb | undefined;
	}): Promise<SystemBackgroundJob[]> {
		return await TaskQueueService.listJobs({
			organizationId: params.organizationId,
			queueName: SYNC_QUEUE_NAME,
			status: "dead_letter",
			limit: params.limit ?? 50,
			cursor: params.cursor,
			tx: params.tx,
		});
	}

	/**
	 * Replays a failed or dead-letter sync task back into pending status.
	 */
	public static async replaySyncJob(
		organizationId: string,
		jobId: string,
		existingTx?: TenantDb | undefined,
	): Promise<ReplaySyncJobResult> {
		const retried = await TaskQueueService.retryJob(jobId, organizationId, existingTx);
		return {
			success: true,
			job: retried,
			message: `Sync job ${jobId} successfully re-enqueued for organization ${organizationId}`,
		};
	}

	/**
	 * Recovers any stale sync tasks stuck in 'processing' state.
	 */
	public static async recoverStaleSyncTasks(
		organizationId: string,
		staleThresholdMs?: number | undefined,
		existingTx?: TenantDb | undefined,
	): Promise<{ recovered: number; deadLettered: number }> {
		return await TaskQueueService.recoverStaleTasks({
			organizationId,
			staleThresholdMs,
			tx: existingTx,
		});
	}
}
