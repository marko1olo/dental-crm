import type { MutationVector, SyncMutationEnvelope, SyncMutationResult } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	type SyncChangeLogEntityKind,
	type SyncChangeLogOp,
	syncChangeLog,
	syncDeviceWatermarks,
	syncEntityVectors,
	syncIdempotencyRecords,
	syncTombstones,
} from "../../../db/schema.js";
import { sql } from "drizzle-orm";
import type { SyncQueueItem, SyncQueueStats } from "./types.js";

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

		const [existingIdempotency] = await tx
			.select()
			.from(syncIdempotencyRecords)
			.where(
				and(
					eq(syncIdempotencyRecords.organizationId, organizationId),
					eq(syncIdempotencyRecords.idempotencyKey, mutation.idempotencyKey),
				),
			)
			.limit(1);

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
	}): Promise<{ entityKind: string; entityId: string; deletedAt: Date; reason: string | null } | null> {
		const { tx, organizationId, entityKind, entityId } = params;
		const normalizedKind =
			entityKind === "patient_administrative_profile" ? "patient" : entityKind;
		const [tomb] = await tx
			.select({
				entityKind: syncTombstones.entityKind,
				entityId: syncTombstones.entityId,
				deletedAt: syncTombstones.deletedAt,
				reason: syncTombstones.reason,
			})
			.from(syncTombstones)
			.where(
				and(
					eq(syncTombstones.organizationId, organizationId),
					eq(syncTombstones.entityKind, normalizedKind as SyncMutationEnvelope["entityKind"]),
					eq(syncTombstones.entityId, entityId),
				),
			)
			.limit(1);
		return tomb ?? null;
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
}
