/**
 * syncWatermarkMaintenanceService.ts — HYB-05 / H-67 Watermark-Safe Retention & TTL Pruning
 *
 * Prunes aged `sync_change_log`, `sync_idempotency_records`, and `sync_tombstones` rows per tenant
 * strictly inside PG18 `FORCE RLS` transactions (`tx: TenantDb`), using composite indexes from DDL 0345:
 *   - `sync_change_log_org_seq_idx` (`organization_id`, `seq_id`)
 *   - `idx_sync_change_log_org_changed_seq` (`organization_id`, `changed_at`, `seq_id`)
 *   - `idx_sync_idempotency_records_org_created` (`organization_id`, `created_at`)
 *   - `sync_tombstones_org_deleted_id_idx` (`organization_id`, `deleted_at`, `id`)
 *   - `idx_sync_device_watermarks_org_seq` (`organization_id`, `last_synced_seq_id`)
 *
 * Safety invariants:
 * 1. Never deletes `sync_change_log` entries with `seq_id > MIN(last_synced_seq_id of active devices)`
 *    or newer than `changeLogTtlDays` (default >= 7 days), so no active tablet/branch node loses deltas.
 * 2. Never deletes `sync_tombstones` while any active device is at `seq = 0`, never deletes tombstones
 *    with `seq_id > safeMaxSeq`, and always keeps rows newer than
 *    `MIN(now - tombstoneTtlDays, MIN(activeDevice.lastPullAt) - 1h)` (clock-skew buffer for trigger-created
 *    tombstones with `seq_id IS NULL`).
 * 3. Devices offline longer than `staleDeviceOfflineDays` (default 30 days) do NOT block pruning
 *    for active devices indefinitely: their watermark is reset to canonical `last_synced_seq_id = 0`
 *    (full snapshot required on reconnect, incrementing `row_version`) and excluded from the active floor.
 * 4. Uses bounded keyset batch deletes (`batchSize` default 500; tombstones capped at <= 1000 with
 *    `FOR UPDATE SKIP LOCKED`) to avoid long locks, WAL bursts, and `n_dead_tup` spikes on 4 GB / HDD hosts.
 */

import { and, asc, eq, gt, inArray, lt, lte, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	syncChangeLog,
	syncDeviceWatermarks,
	syncIdempotencyRecords,
	syncTombstones,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { escapeLikePattern } from "../../lib/sqlLike.js";
import { withCrossTenantInfra } from "../../security/publicTokenResolver.js";

const maintenanceLogger = createApiLogger("syncWatermarkMaintenanceService");

export const DEFAULT_CHANGE_LOG_TTL_DAYS = 7;
export const DEFAULT_IDEMPOTENCY_TTL_DAYS = 30;
export const DEFAULT_TOMBSTONE_TTL_DAYS = 180;
export const DEFAULT_STALE_DEVICE_OFFLINE_DAYS = 30;
export const DEFAULT_OFFSITE_MAX_RETENTION_DAYS = 365;
export const DEFAULT_ORPHAN_CHANGE_LOG_TTL_DAYS = 30;
export const DEFAULT_ORPHAN_TOMBSTONE_TTL_DAYS = 180;
export const DEFAULT_PRUNE_BATCH_SIZE = 500;
export const MAX_TOMBSTONE_PRUNE_BATCH_SIZE = 1000;
export const DEFAULT_MAX_BATCHES_PER_ORG = 100;
export const DEFAULT_MAX_ORGS_PER_CYCLE = 500;
const TOMBSTONE_CLOCK_SKEW_BUFFER_MS = 60 * 60_000;

/**
 * Watermark client_id prefixes reserved for offsite cloud backup / delta replication
 * from clinic Master PCs (`solo_local` / `server_host` -> RF Cloud Vault).
 * Protected from the 30-day stale tablet sweep so offline clinics never lose
 * un-uploaded `sync_change_log` deltas during extended internet outages.
 */
export const OFFSITE_CLOUD_BACKUP_CLIENT_PREFIXES: readonly string[] = [
	"offsite_cloud_backup",
	"cloud_vault_replica",
];

export function isProtectedOffsiteWatermarkClientId(
	clientId: string,
	prefixes: readonly string[] = OFFSITE_CLOUD_BACKUP_CLIENT_PREFIXES,
): boolean {
	const normalized = clientId.trim().toLowerCase();
	if (!normalized) return false;
	return prefixes.some((prefix) => normalized.startsWith(prefix.trim().toLowerCase()));
}

const MS_PER_DAY = 86_400_000;

export interface SyncWatermarkMaintenanceOptions {
	readonly now?: Date | undefined;
	readonly changeLogTtlDays?: number | undefined;
	readonly idempotencyTtlDays?: number | undefined;
	readonly tombstoneTtlDays?: number | undefined;
	readonly orphanTombstoneTtlDays?: number | undefined;
	readonly staleDeviceOfflineDays?: number | undefined;
	readonly offsiteMaxRetentionDays?: number | undefined;
	readonly protectedClientPrefixes?: readonly string[] | undefined;
	readonly orphanChangeLogTtlDays?: number | undefined;
	readonly batchSize?: number | undefined;
	readonly maxBatchesPerOrg?: number | undefined;
	readonly shouldStop?: (() => boolean) | undefined;
}

export interface SyncWatermarkMaintenanceOrgResult {
	readonly organizationId: string;
	readonly activeDeviceCount: number;
	readonly staleDeviceCount: number;
	readonly protectedOffsiteClientIds: string[];
	readonly markedFullSnapshotClientIds: string[];
	readonly safeMaxSeqId: string | null;
	readonly deletedChangeLogCount: number;
	readonly deletedIdempotencyCount: number;
	readonly deletedTombstoneCount: number;
	readonly changeLogBatches: number;
	readonly idempotencyBatches: number;
	readonly tombstoneBatches: number;
}

export interface RunSyncWatermarkMaintenanceOptions extends SyncWatermarkMaintenanceOptions {
	readonly organizationId?: string | undefined;
	readonly continueOnError?: boolean | undefined;
	readonly shouldStop?: (() => boolean) | undefined;
	readonly maxOrgsPerCycle?: number | undefined;
}

export interface SyncWatermarkMaintenanceSummary {
	readonly executedAt: string;
	readonly organizationsProcessed: number;
	readonly totalDeletedChangeLogCount: number;
	readonly totalDeletedIdempotencyCount: number;
	readonly totalDeletedTombstoneCount: number;
	readonly totalMarkedFullSnapshotDevices: number;
	readonly failedOrganizationIds: string[];
	readonly perOrgResults: SyncWatermarkMaintenanceOrgResult[];
}

function clampPositiveInt(value: number | undefined, fallback: number, min: number, max: number): number {
	if (value === undefined || !Number.isFinite(value)) return fallback;
	return Math.max(min, Math.min(max, Math.trunc(value)));
}

const ISO_UTC_MICROS_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{6})Z$/;

function parseIsoUtcMicrosToBigInt(isoUtc: string): bigint {
	const match = ISO_UTC_MICROS_RE.exec(isoUtc);
	if (!match) {
		throw new Error(`Invalid UTC microsecond timestamp from PostgreSQL: ${isoUtc}`);
	}
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	const hour = Number(match[4]);
	const minute = Number(match[5]);
	const second = Number(match[6]);
	const micros = Number(match[7]);
	const dt = new Date(0);
	dt.setUTCFullYear(year, month - 1, day);
	dt.setUTCHours(hour, minute, second, 0);
	return BigInt(dt.getTime()) * 1000n + BigInt(micros);
}

/**
 * Performs watermark-safe keyset batch cleanup of `sync_change_log` and `sync_idempotency_records`
 * for a single organization strictly inside an active `TenantDb` (`FORCE RLS`) transaction.
 */
export async function pruneTenantSyncLogsInTx(
	tx: TenantDb,
	organizationId: string,
	options: SyncWatermarkMaintenanceOptions = {},
): Promise<SyncWatermarkMaintenanceOrgResult> {
	const now = options.now ?? new Date();
	const changeLogTtlDays = clampPositiveInt(options.changeLogTtlDays, DEFAULT_CHANGE_LOG_TTL_DAYS, 1, 3650);
	const idempotencyTtlDays = clampPositiveInt(options.idempotencyTtlDays, DEFAULT_IDEMPOTENCY_TTL_DAYS, 1, 3650);
	const tombstoneTtlDays = clampPositiveInt(options.tombstoneTtlDays, DEFAULT_TOMBSTONE_TTL_DAYS, 1, 3650);
	const staleDeviceOfflineDays = clampPositiveInt(
		options.staleDeviceOfflineDays,
		DEFAULT_STALE_DEVICE_OFFLINE_DAYS,
		1,
		3650,
	);
	const offsiteMaxRetentionDays = clampPositiveInt(
		options.offsiteMaxRetentionDays,
		Math.max(DEFAULT_OFFSITE_MAX_RETENTION_DAYS, staleDeviceOfflineDays),
		staleDeviceOfflineDays,
		3650,
	);
	const protectedPrefixes =
		options.protectedClientPrefixes && options.protectedClientPrefixes.length > 0
			? options.protectedClientPrefixes
			: OFFSITE_CLOUD_BACKUP_CLIENT_PREFIXES;
	const orphanChangeLogTtlDays = clampPositiveInt(
		options.orphanChangeLogTtlDays,
		Math.max(changeLogTtlDays, staleDeviceOfflineDays),
		changeLogTtlDays,
		3650,
	);
	const orphanTombstoneTtlDays = clampPositiveInt(
		options.orphanTombstoneTtlDays,
		Math.max(tombstoneTtlDays, staleDeviceOfflineDays, DEFAULT_ORPHAN_TOMBSTONE_TTL_DAYS),
		tombstoneTtlDays,
		3650,
	);
	const batchSize = clampPositiveInt(options.batchSize, DEFAULT_PRUNE_BATCH_SIZE, 1, 2000);
	const tombstoneBatchSize = Math.min(batchSize, MAX_TOMBSTONE_PRUNE_BATCH_SIZE);
	const maxBatchesPerOrg = clampPositiveInt(options.maxBatchesPerOrg, DEFAULT_MAX_BATCHES_PER_ORG, 1, 1000);

	const changeLogCutoff = new Date(now.getTime() - changeLogTtlDays * MS_PER_DAY);
	const idempotencyCutoff = new Date(now.getTime() - idempotencyTtlDays * MS_PER_DAY);
	const tombstoneCutoff = new Date(now.getTime() - tombstoneTtlDays * MS_PER_DAY);
	const orphanTombstoneCutoff = new Date(now.getTime() - orphanTombstoneTtlDays * MS_PER_DAY);
	const staleDeviceCutoff = new Date(now.getTime() - staleDeviceOfflineDays * MS_PER_DAY);
	const offsiteHardCutoff = new Date(now.getTime() - offsiteMaxRetentionDays * MS_PER_DAY);
	const orphanCutoff = new Date(now.getTime() - orphanChangeLogTtlDays * MS_PER_DAY);

	// 1. Load all registered watermarks once so protected offsite backup/delta consumers
	//    (`offsite_cloud_backup*`, `cloud_vault_replica*`) are never evicted by the 30d tablet sweep.
	const allDevices = await tx
		.select({
			id: syncDeviceWatermarks.id,
			clientId: syncDeviceWatermarks.clientId,
			lastSyncedSeqId: syncDeviceWatermarks.lastSyncedSeqId,
			lastPullAt: syncDeviceWatermarks.lastPullAt,
		})
		.from(syncDeviceWatermarks)
		.where(eq(syncDeviceWatermarks.organizationId, organizationId))
		.orderBy(asc(syncDeviceWatermarks.id));

	const staleDevices: typeof allDevices = [];
	const activeDevices: typeof allDevices = [];
	const protectedOffsiteClientIds: string[] = [];

	for (const device of allDevices) {
		const isProtectedOffsite = isProtectedOffsiteWatermarkClientId(
			device.clientId,
			protectedPrefixes,
		);
		if (isProtectedOffsite) {
			if (device.lastPullAt.getTime() < offsiteHardCutoff.getTime()) {
				staleDevices.push(device);
				maintenanceLogger.warn(
					{
						organizationId,
						clientId: device.clientId,
						lastPullAt: device.lastPullAt.toISOString(),
						offsiteMaxRetentionDays,
					},
					"[SyncWatermarkMaintenance] Offsite backup watermark exceeded max retention; forcing full snapshot reset",
				);
			} else {
				protectedOffsiteClientIds.push(device.clientId);
				activeDevices.push(device);
			}
			continue;
		}
		if (device.lastPullAt.getTime() < staleDeviceCutoff.getTime()) {
			staleDevices.push(device);
		} else {
			activeDevices.push(device);
		}
	}

	const staleIdsToReset = staleDevices
		.filter((row) => row.lastSyncedSeqId > 0n)
		.map((row) => row.id);

	if (staleIdsToReset.length > 0) {
		await tx
			.update(syncDeviceWatermarks)
			.set({
				lastSyncedSeqId: 0n,
				rowVersion: sql`${syncDeviceWatermarks.rowVersion} + 1`,
				updatedAt: now,
			})
			.where(
				and(
					eq(syncDeviceWatermarks.organizationId, organizationId),
					inArray(syncDeviceWatermarks.id, staleIdsToReset),
				),
			);
	}

	const markedFullSnapshotClientIds = staleDevices.map((row) => row.clientId);

	// 2. Compute safe pruning upper bound exclusively over ACTIVE devices + protected offsite consumers.
	const activeDeviceCount = activeDevices.length;
	let safeMaxSeq: bigint | null = null;
	let effectiveChangeLogCutoff = changeLogCutoff;
	let shouldPruneChangeLog = true;

	if (activeDeviceCount > 0) {
		let minSeq: bigint | null = null;
		for (const dev of activeDevices) {
			if (minSeq === null || dev.lastSyncedSeqId < minSeq) {
				minSeq = dev.lastSyncedSeqId;
			}
		}
		if (minSeq !== null) {
			safeMaxSeq = minSeq;
			if (safeMaxSeq <= 0n) {
				// An active device or offsite cloud backup consumer is still at seq 0 -> protect all logs
				shouldPruneChangeLog = false;
			}
		} else {
			shouldPruneChangeLog = false;
		}
	} else {
		// No active devices (either zero devices at all, or only stale >30d devices) -> retain 30d orphan window
		effectiveChangeLogCutoff = orphanCutoff;
	}

	// 3. Keyset batch delete on `sync_change_log` using `(organization_id, seq_id)` & `(organization_id, changed_at, seq_id)`
	let deletedChangeLogCount = 0;
	let changeLogBatches = 0;

	if (shouldPruneChangeLog) {
		while (changeLogBatches < maxBatchesPerOrg) {
			if (options.shouldStop?.()) break;
			const conditions = [
				eq(syncChangeLog.organizationId, organizationId),
				lt(syncChangeLog.changedAt, effectiveChangeLogCutoff),
			];
			if (safeMaxSeq !== null) {
				conditions.push(lte(syncChangeLog.seqId, safeMaxSeq));
			}

			const batchRows = await tx
				.select({ seqId: syncChangeLog.seqId })
				.from(syncChangeLog)
				.where(and(...conditions))
				.orderBy(asc(syncChangeLog.seqId))
				.limit(batchSize);

			if (batchRows.length === 0) {
				break;
			}

			const seqIds = batchRows.map((r) => r.seqId);
			await tx
				.delete(syncChangeLog)
				.where(
					and(
						eq(syncChangeLog.organizationId, organizationId),
						inArray(syncChangeLog.seqId, seqIds),
					),
				);

			deletedChangeLogCount += seqIds.length;
			changeLogBatches += 1;
			if (batchRows.length < batchSize) {
				break;
			}
		}
	}

	// 4. Keyset batch delete on expired `sync_idempotency_records` using `idx_sync_idempotency_records_org_created`
	let deletedIdempotencyCount = 0;
	let idempotencyBatches = 0;

	while (idempotencyBatches < maxBatchesPerOrg) {
		if (options.shouldStop?.()) break;
		const batchRows = await tx
			.select({ id: syncIdempotencyRecords.id })
			.from(syncIdempotencyRecords)
			.where(
				and(
					eq(syncIdempotencyRecords.organizationId, organizationId),
					lt(syncIdempotencyRecords.createdAt, idempotencyCutoff),
				),
			)
			.orderBy(asc(syncIdempotencyRecords.createdAt), asc(syncIdempotencyRecords.id))
			.limit(batchSize);

		if (batchRows.length === 0) {
			break;
		}

		const ids = batchRows.map((r) => r.id);
		await tx
			.delete(syncIdempotencyRecords)
			.where(
				and(
					eq(syncIdempotencyRecords.organizationId, organizationId),
					inArray(syncIdempotencyRecords.id, ids),
				),
			);

		deletedIdempotencyCount += ids.length;
		idempotencyBatches += 1;
		if (batchRows.length < batchSize) {
			break;
		}
	}

	// 5. Watermark-safe bounded batch delete on `sync_tombstones` using `sync_tombstones_org_deleted_id_idx`
	//    (LIMIT <= 1000 + FOR UPDATE SKIP LOCKED). Protects rows when any active device is at seq 0,
	//    protects rows with `seq_id > safeMaxSeq`, and bounds trigger-created tombstones (`seq_id IS NULL`)
	//    by `MIN(tombstoneCutoff, MIN(activeDevice.lastPullAt) - 1h)` clock-skew margin.
	let deletedTombstoneCount = 0;
	let tombstoneBatches = 0;
	let shouldPruneTombstones = true;
	let effectiveTombstoneCutoff = tombstoneCutoff;
	let tombstoneSeqBound: bigint | null = null;

	if (activeDeviceCount > 0) {
		if (safeMaxSeq === null || safeMaxSeq <= 0n) {
			shouldPruneTombstones = false;
		} else {
			let oldestActivePullMs = Number.POSITIVE_INFINITY;
			for (const dev of activeDevices) {
				const pullMs = dev.lastPullAt.getTime();
				if (pullMs < oldestActivePullMs) {
					oldestActivePullMs = pullMs;
				}
			}
			const safePullCutoffMs = oldestActivePullMs - TOMBSTONE_CLOCK_SKEW_BUFFER_MS;
			effectiveTombstoneCutoff = new Date(Math.min(tombstoneCutoff.getTime(), safePullCutoffMs));
			tombstoneSeqBound = safeMaxSeq;
		}
	} else {
		effectiveTombstoneCutoff = orphanTombstoneCutoff;
	}

	if (shouldPruneTombstones) {
		while (tombstoneBatches < maxBatchesPerOrg) {
			if (options.shouldStop?.()) break;
			const seqGuard =
				tombstoneSeqBound !== null
					? sql`AND (seq_id IS NULL OR seq_id <= ${tombstoneSeqBound.toString()}::bigint)`
					: sql``;
			const deleteRes = await tx.execute(sql`
				WITH doomed AS (
					SELECT id
					FROM sync_tombstones
					WHERE organization_id = ${organizationId}::uuid
						AND deleted_at < ${effectiveTombstoneCutoff}
						${seqGuard}
					ORDER BY deleted_at ASC, id ASC
					LIMIT ${tombstoneBatchSize}
					FOR UPDATE SKIP LOCKED
				)
				DELETE FROM sync_tombstones AS target
				USING doomed
				WHERE target.id = doomed.id
					AND target.organization_id = ${organizationId}::uuid
			`);
			const removed = typeof deleteRes.rowCount === "number" ? deleteRes.rowCount : 0;
			if (removed === 0) {
				break;
			}
			deletedTombstoneCount += removed;
			tombstoneBatches += 1;
			if (removed < tombstoneBatchSize) {
				break;
			}
		}
	}

	return {
		organizationId,
		activeDeviceCount,
		staleDeviceCount: staleDevices.length,
		protectedOffsiteClientIds,
		markedFullSnapshotClientIds,
		safeMaxSeqId: safeMaxSeq !== null ? safeMaxSeq.toString() : null,
		deletedChangeLogCount,
		deletedIdempotencyCount,
		deletedTombstoneCount,
		changeLogBatches,
		idempotencyBatches,
		tombstoneBatches,
	};
}

/**
 * O(1) cross-tenant index discovery of organizations that actually hold aged
 * `sync_change_log` rows, expired `sync_idempotency_records`, or stale offline
 * `sync_device_watermarks` — preventing O(N) empty READ WRITE transactions
 * across hundreds of sleeping clinics in multi-tenant cloud deployments.
 */
export async function discoverOrganizationsNeedingSyncMaintenance(
	options: Pick<
		RunSyncWatermarkMaintenanceOptions,
		| "now"
		| "changeLogTtlDays"
		| "idempotencyTtlDays"
		| "tombstoneTtlDays"
		| "staleDeviceOfflineDays"
		| "offsiteMaxRetentionDays"
		| "protectedClientPrefixes"
		| "maxOrgsPerCycle"
	> = {},
): Promise<string[]> {
	const now = options.now ?? new Date();
	const changeLogTtlDays = clampPositiveInt(
		options.changeLogTtlDays,
		DEFAULT_CHANGE_LOG_TTL_DAYS,
		1,
		3650,
	);
	const idempotencyTtlDays = clampPositiveInt(
		options.idempotencyTtlDays,
		DEFAULT_IDEMPOTENCY_TTL_DAYS,
		1,
		3650,
	);
	const tombstoneTtlDays = clampPositiveInt(
		options.tombstoneTtlDays,
		DEFAULT_TOMBSTONE_TTL_DAYS,
		1,
		3650,
	);
	const staleDeviceOfflineDays = clampPositiveInt(
		options.staleDeviceOfflineDays,
		DEFAULT_STALE_DEVICE_OFFLINE_DAYS,
		1,
		3650,
	);
	const offsiteMaxRetentionDays = clampPositiveInt(
		options.offsiteMaxRetentionDays,
		Math.max(DEFAULT_OFFSITE_MAX_RETENTION_DAYS, staleDeviceOfflineDays),
		staleDeviceOfflineDays,
		3650,
	);
	const protectedPrefixes =
		options.protectedClientPrefixes && options.protectedClientPrefixes.length > 0
			? options.protectedClientPrefixes
			: OFFSITE_CLOUD_BACKUP_CLIENT_PREFIXES;
	const maxOrgsPerCycle = clampPositiveInt(
		options.maxOrgsPerCycle,
		DEFAULT_MAX_ORGS_PER_CYCLE,
		1,
		5000,
	);

	const changeLogCutoff = new Date(now.getTime() - changeLogTtlDays * MS_PER_DAY);
	const idempotencyCutoff = new Date(now.getTime() - idempotencyTtlDays * MS_PER_DAY);
	const tombstoneCutoff = new Date(now.getTime() - tombstoneTtlDays * MS_PER_DAY);
	const staleDeviceCutoff = new Date(now.getTime() - staleDeviceOfflineDays * MS_PER_DAY);
	const offsiteHardCutoff = new Date(now.getTime() - offsiteMaxRetentionDays * MS_PER_DAY);

	const notProtectedExprs = protectedPrefixes.map(
		(prefix) =>
			sql`lower(${syncDeviceWatermarks.clientId}) NOT LIKE ${`${escapeLikePattern(prefix.trim().toLowerCase())}%`} ESCAPE '\\'`,
	);
	const staleEligibilityCond = or(
		and(
			lt(syncDeviceWatermarks.lastPullAt, staleDeviceCutoff),
			...notProtectedExprs,
		),
		lt(syncDeviceWatermarks.lastPullAt, offsiteHardCutoff),
	);

	// Execute sequentially inside the single PG transaction (avoids pg@9 parallel-query deprecation).
	// Each table selects oldest-first (`GROUP BY organization_id ORDER BY MIN(<age_col>) ASC, organization_id ASC`)
	// with exact PG microsecond UTC strings; cross-table merge prioritizes largest overdue age past each
	// table's own TTL (`cutoff - MIN(age)`) so 180d tombstones never starve 7d change_log or 30d watermarks.
	return withCrossTenantInfra(async (tx) => {
		const minLastPullAtExpr = sql`MIN(${syncDeviceWatermarks.lastPullAt})`;
		const minIdempotencyCreatedAtExpr = sql`MIN(${syncIdempotencyRecords.createdAt})`;
		const minChangeLogChangedAtExpr = sql`MIN(${syncChangeLog.changedAt})`;
		const minTombstoneDeletedAtExpr = sql`MIN(${syncTombstones.deletedAt})`;

		const staleWatermarkOrgs = await tx
			.select({
				organizationId: syncDeviceWatermarks.organizationId,
				oldestIso: sql<string>`to_char(${minLastPullAtExpr} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
			})
			.from(syncDeviceWatermarks)
			.where(
				and(
					staleEligibilityCond,
					gt(syncDeviceWatermarks.lastSyncedSeqId, 0n),
				),
			)
			.groupBy(syncDeviceWatermarks.organizationId)
			.orderBy(asc(minLastPullAtExpr), asc(syncDeviceWatermarks.organizationId))
			.limit(maxOrgsPerCycle);

		const expiredIdempotencyOrgs = await tx
			.select({
				organizationId: syncIdempotencyRecords.organizationId,
				oldestIso: sql<string>`to_char(${minIdempotencyCreatedAtExpr} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
			})
			.from(syncIdempotencyRecords)
			.where(lt(syncIdempotencyRecords.createdAt, idempotencyCutoff))
			.groupBy(syncIdempotencyRecords.organizationId)
			.orderBy(asc(minIdempotencyCreatedAtExpr), asc(syncIdempotencyRecords.organizationId))
			.limit(maxOrgsPerCycle);

		const agedChangeLogOrgs = await tx
			.select({
				organizationId: syncChangeLog.organizationId,
				oldestIso: sql<string>`to_char(${minChangeLogChangedAtExpr} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
			})
			.from(syncChangeLog)
			.where(lt(syncChangeLog.changedAt, changeLogCutoff))
			.groupBy(syncChangeLog.organizationId)
			.orderBy(asc(minChangeLogChangedAtExpr), asc(syncChangeLog.organizationId))
			.limit(maxOrgsPerCycle);

		// Uses PG18 B-tree Skip Scan on `sync_tombstones_org_deleted_id_idx (organization_id, deleted_at, id)`.
		const agedTombstoneOrgs = await tx
			.select({
				organizationId: syncTombstones.organizationId,
				oldestIso: sql<string>`to_char(${minTombstoneDeletedAtExpr} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
			})
			.from(syncTombstones)
			.where(lt(syncTombstones.deletedAt, tombstoneCutoff))
			.groupBy(syncTombstones.organizationId)
			.orderBy(asc(minTombstoneDeletedAtExpr), asc(syncTombstones.organizationId))
			.limit(maxOrgsPerCycle);

		const bestByOrg = new Map<
			string,
			{ readonly overdueMicros: bigint; readonly oldestIso: string }
		>();
		const sources: ReadonlyArray<{
			readonly rows: ReadonlyArray<{ readonly organizationId: string; readonly oldestIso: string }>;
			readonly cutoffMicros: bigint;
		}> = [
			{ rows: staleWatermarkOrgs, cutoffMicros: BigInt(staleDeviceCutoff.getTime()) * 1000n },
			{ rows: expiredIdempotencyOrgs, cutoffMicros: BigInt(idempotencyCutoff.getTime()) * 1000n },
			{ rows: agedChangeLogOrgs, cutoffMicros: BigInt(changeLogCutoff.getTime()) * 1000n },
			{ rows: agedTombstoneOrgs, cutoffMicros: BigInt(tombstoneCutoff.getTime()) * 1000n },
		];
		for (const source of sources) {
			for (const row of source.rows) {
				const overdueMicros = source.cutoffMicros - parseIsoUtcMicrosToBigInt(row.oldestIso);
				const prev = bestByOrg.get(row.organizationId);
				if (
					prev === undefined ||
					overdueMicros > prev.overdueMicros ||
					(overdueMicros === prev.overdueMicros && row.oldestIso < prev.oldestIso)
				) {
					bestByOrg.set(row.organizationId, { overdueMicros, oldestIso: row.oldestIso });
				}
			}
		}

		return Array.from(bestByOrg.entries())
			.sort((a, b) => {
				if (a[1].overdueMicros > b[1].overdueMicros) return -1;
				if (a[1].overdueMicros < b[1].overdueMicros) return 1;
				if (a[1].oldestIso < b[1].oldestIso) return -1;
				if (a[1].oldestIso > b[1].oldestIso) return 1;
				if (a[0] < b[0]) return -1;
				if (a[0] > b[0]) return 1;
				return 0;
			})
			.slice(0, maxOrgsPerCycle)
			.map(([organizationId]) => organizationId);
	});
}

/**
 * Runs watermark-safe retention maintenance for one organization or ONLY across
 * organizations with eligible aged rows (avoiding O(N) empty write transactions
 * on sleeping clinics while preserving strict PG18 `FORCE RLS` write isolation).
 */
export async function runSyncWatermarkMaintenance(
	options: RunSyncWatermarkMaintenanceOptions = {},
): Promise<SyncWatermarkMaintenanceSummary> {
	const now = options.now ?? new Date();
	const perOrgResults: SyncWatermarkMaintenanceOrgResult[] = [];
	const failedOrganizationIds: string[] = [];

	const tenantOpts: SyncWatermarkMaintenanceOptions = {
		now,
		changeLogTtlDays: options.changeLogTtlDays,
		idempotencyTtlDays: options.idempotencyTtlDays,
		tombstoneTtlDays: options.tombstoneTtlDays,
		orphanTombstoneTtlDays: options.orphanTombstoneTtlDays,
		staleDeviceOfflineDays: options.staleDeviceOfflineDays,
		offsiteMaxRetentionDays: options.offsiteMaxRetentionDays,
		protectedClientPrefixes: options.protectedClientPrefixes,
		orphanChangeLogTtlDays: options.orphanChangeLogTtlDays,
		batchSize: options.batchSize,
		maxBatchesPerOrg: options.maxBatchesPerOrg,
		shouldStop: options.shouldStop,
	};

	const singleOrgId = options.organizationId;
	if (singleOrgId) {
		const result = await withTenantWriteCtx(singleOrgId, (tx) =>
			pruneTenantSyncLogsInTx(tx, singleOrgId, tenantOpts),
		);
		perOrgResults.push(result);
	} else {
		const candidateOrgIds = await discoverOrganizationsNeedingSyncMaintenance({
			now,
			changeLogTtlDays: options.changeLogTtlDays,
			idempotencyTtlDays: options.idempotencyTtlDays,
			tombstoneTtlDays: options.tombstoneTtlDays,
			staleDeviceOfflineDays: options.staleDeviceOfflineDays,
			offsiteMaxRetentionDays: options.offsiteMaxRetentionDays,
			protectedClientPrefixes: options.protectedClientPrefixes,
			maxOrgsPerCycle: options.maxOrgsPerCycle,
		});
		const continueOnError = options.continueOnError ?? true;
		for (const orgId of candidateOrgIds) {
			if (options.shouldStop?.()) break;
			try {
				const result = await withTenantWriteCtx(orgId, (tx) =>
					pruneTenantSyncLogsInTx(tx, orgId, tenantOpts),
				);
				perOrgResults.push(result);
			} catch (err: unknown) {
				if (!continueOnError) {
					throw err;
				}
				failedOrganizationIds.push(orgId);
				maintenanceLogger.warn(
					{ err: safeLogError(err), organizationId: orgId },
					"[SyncWatermarkMaintenance] Failed to prune sync logs for organization",
				);
			}
		}
	}

	let totalDeletedChangeLogCount = 0;
	let totalDeletedIdempotencyCount = 0;
	let totalDeletedTombstoneCount = 0;
	let totalMarkedFullSnapshotDevices = 0;

	for (const res of perOrgResults) {
		totalDeletedChangeLogCount += res.deletedChangeLogCount;
		totalDeletedIdempotencyCount += res.deletedIdempotencyCount;
		totalDeletedTombstoneCount += res.deletedTombstoneCount;
		totalMarkedFullSnapshotDevices += res.markedFullSnapshotClientIds.length;
	}

	if (
		totalDeletedChangeLogCount > 0 ||
		totalDeletedIdempotencyCount > 0 ||
		totalDeletedTombstoneCount > 0 ||
		totalMarkedFullSnapshotDevices > 0
	) {
		maintenanceLogger.info(
			{
				organizationsProcessed: perOrgResults.length,
				totalDeletedChangeLogCount,
				totalDeletedIdempotencyCount,
				totalDeletedTombstoneCount,
				totalMarkedFullSnapshotDevices,
			},
			"[SyncWatermarkMaintenance] Completed TTL pruning cycle",
		);
	}

	return {
		executedAt: now.toISOString(),
		organizationsProcessed: perOrgResults.length,
		totalDeletedChangeLogCount,
		totalDeletedIdempotencyCount,
		totalDeletedTombstoneCount,
		totalMarkedFullSnapshotDevices,
		failedOrganizationIds,
		perOrgResults,
	};
}
