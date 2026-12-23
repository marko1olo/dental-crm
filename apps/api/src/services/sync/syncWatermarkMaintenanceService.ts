/**
 * syncWatermarkMaintenanceService.ts — HYB-05 / H-67 Watermark-Safe Retention & TTL Pruning
 *
 * Prunes aged `sync_change_log` and `sync_idempotency_records` rows per tenant strictly inside
 * PG18 `FORCE RLS` transactions (`tx: TenantDb`), using composite indexes from DDL 0345:
 *   - `sync_change_log_org_seq_idx` (`organization_id`, `seq_id`)
 *   - `idx_sync_change_log_org_changed_seq` (`organization_id`, `changed_at`, `seq_id`)
 *   - `idx_sync_idempotency_records_org_created` (`organization_id`, `created_at`)
 *   - `idx_sync_device_watermarks_org_seq` (`organization_id`, `last_synced_seq_id`)
 *
 * Safety invariants:
 * 1. Never deletes `sync_change_log` entries with `seq_id > MIN(last_synced_seq_id of active devices)`
 *    or newer than `changeLogTtlDays` (default >= 7 days), so no active tablet/branch node loses deltas.
 * 2. Devices offline longer than `staleDeviceOfflineDays` (default 30 days) do NOT block pruning
 *    for active devices indefinitely: their watermark is reset to canonical `last_synced_seq_id = 0`
 *    (full snapshot required on reconnect, incrementing `row_version`) and excluded from the active floor.
 * 3. Uses bounded keyset batch deletes (`batchSize` default 500) to avoid long locks on 4 GB / HDD hosts.
 */

import { and, asc, eq, gt, inArray, lt, lte, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	syncChangeLog,
	syncDeviceWatermarks,
	syncIdempotencyRecords,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { withCrossTenantInfra } from "../../security/publicTokenResolver.js";

const maintenanceLogger = createApiLogger("syncWatermarkMaintenanceService");

export const DEFAULT_CHANGE_LOG_TTL_DAYS = 7;
export const DEFAULT_IDEMPOTENCY_TTL_DAYS = 30;
export const DEFAULT_STALE_DEVICE_OFFLINE_DAYS = 30;
export const DEFAULT_OFFSITE_MAX_RETENTION_DAYS = 365;
export const DEFAULT_ORPHAN_CHANGE_LOG_TTL_DAYS = 30;
export const DEFAULT_PRUNE_BATCH_SIZE = 500;
export const DEFAULT_MAX_BATCHES_PER_ORG = 100;
export const DEFAULT_MAX_ORGS_PER_CYCLE = 500;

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
	readonly staleDeviceOfflineDays?: number | undefined;
	readonly offsiteMaxRetentionDays?: number | undefined;
	readonly protectedClientPrefixes?: readonly string[] | undefined;
	readonly orphanChangeLogTtlDays?: number | undefined;
	readonly batchSize?: number | undefined;
	readonly maxBatchesPerOrg?: number | undefined;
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
	readonly changeLogBatches: number;
	readonly idempotencyBatches: number;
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
	readonly totalMarkedFullSnapshotDevices: number;
	readonly failedOrganizationIds: string[];
	readonly perOrgResults: SyncWatermarkMaintenanceOrgResult[];
}

function clampPositiveInt(value: number | undefined, fallback: number, min: number, max: number): number {
	if (value === undefined || !Number.isFinite(value)) return fallback;
	return Math.max(min, Math.min(max, Math.trunc(value)));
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
	const batchSize = clampPositiveInt(options.batchSize, DEFAULT_PRUNE_BATCH_SIZE, 1, 2000);
	const maxBatchesPerOrg = clampPositiveInt(options.maxBatchesPerOrg, DEFAULT_MAX_BATCHES_PER_ORG, 1, 1000);

	const changeLogCutoff = new Date(now.getTime() - changeLogTtlDays * MS_PER_DAY);
	const idempotencyCutoff = new Date(now.getTime() - idempotencyTtlDays * MS_PER_DAY);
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
	} else if (staleDevices.length === 0) {
		// No registered devices at all -> retain 30d orphan window before pruning
		effectiveChangeLogCutoff = orphanCutoff;
	}

	// 3. Keyset batch delete on `sync_change_log` using `(organization_id, seq_id)` & `(organization_id, changed_at, seq_id)`
	let deletedChangeLogCount = 0;
	let changeLogBatches = 0;

	if (shouldPruneChangeLog) {
		while (changeLogBatches < maxBatchesPerOrg) {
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

	return {
		organizationId,
		activeDeviceCount,
		staleDeviceCount: staleDevices.length,
		protectedOffsiteClientIds,
		markedFullSnapshotClientIds,
		safeMaxSeqId: safeMaxSeq !== null ? safeMaxSeq.toString() : null,
		deletedChangeLogCount,
		deletedIdempotencyCount,
		changeLogBatches,
		idempotencyBatches,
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
	const staleDeviceCutoff = new Date(now.getTime() - staleDeviceOfflineDays * MS_PER_DAY);
	const offsiteHardCutoff = new Date(now.getTime() - offsiteMaxRetentionDays * MS_PER_DAY);

	const notProtectedExprs = protectedPrefixes.map(
		(prefix) =>
			sql`lower(${syncDeviceWatermarks.clientId}) NOT LIKE ${`${prefix.trim().toLowerCase()}%`}`,
	);
	const staleEligibilityCond = or(
		and(
			lt(syncDeviceWatermarks.lastPullAt, staleDeviceCutoff),
			...notProtectedExprs,
		),
		lt(syncDeviceWatermarks.lastPullAt, offsiteHardCutoff),
	);

	// Execute sequentially inside the single PG transaction (avoids pg@9 parallel-query deprecation).
	// Interleave / prioritize staleWatermarkOrgs and expiredIdempotencyOrgs before agedChangeLogOrgs
	// so large multi-tenant deployments (1000+ orgs in sync_change_log) never starve watermark resets
	// or idempotency cleanups behind an arbitrary alphabetical slice.
	return withCrossTenantInfra(async (tx) => {
		const staleWatermarkOrgs = await tx
			.selectDistinct({ organizationId: syncDeviceWatermarks.organizationId })
			.from(syncDeviceWatermarks)
			.where(
				and(
					staleEligibilityCond,
					gt(syncDeviceWatermarks.lastSyncedSeqId, 0n),
				),
			)
			.orderBy(asc(syncDeviceWatermarks.organizationId))
			.limit(maxOrgsPerCycle);

		const expiredIdempotencyOrgs = await tx
			.selectDistinct({ organizationId: syncIdempotencyRecords.organizationId })
			.from(syncIdempotencyRecords)
			.where(lt(syncIdempotencyRecords.createdAt, idempotencyCutoff))
			.orderBy(asc(syncIdempotencyRecords.organizationId))
			.limit(maxOrgsPerCycle);

		const agedChangeLogOrgs = await tx
			.selectDistinct({ organizationId: syncChangeLog.organizationId })
			.from(syncChangeLog)
			.where(lt(syncChangeLog.changedAt, changeLogCutoff))
			.orderBy(asc(syncChangeLog.organizationId))
			.limit(maxOrgsPerCycle);

		const result: string[] = [];
		const seen = new Set<string>();
		const sources = [staleWatermarkOrgs, expiredIdempotencyOrgs, agedChangeLogOrgs];
		const maxLen = Math.max(
			staleWatermarkOrgs.length,
			expiredIdempotencyOrgs.length,
			agedChangeLogOrgs.length,
		);
		for (let i = 0; i < maxLen && result.length < maxOrgsPerCycle; i += 1) {
			for (const src of sources) {
				const row = src[i];
				if (!row || seen.has(row.organizationId)) continue;
				seen.add(row.organizationId);
				result.push(row.organizationId);
				if (result.length >= maxOrgsPerCycle) break;
			}
		}
		return result;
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
		staleDeviceOfflineDays: options.staleDeviceOfflineDays,
		offsiteMaxRetentionDays: options.offsiteMaxRetentionDays,
		protectedClientPrefixes: options.protectedClientPrefixes,
		orphanChangeLogTtlDays: options.orphanChangeLogTtlDays,
		batchSize: options.batchSize,
		maxBatchesPerOrg: options.maxBatchesPerOrg,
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
	let totalMarkedFullSnapshotDevices = 0;

	for (const res of perOrgResults) {
		totalDeletedChangeLogCount += res.deletedChangeLogCount;
		totalDeletedIdempotencyCount += res.deletedIdempotencyCount;
		totalMarkedFullSnapshotDevices += res.markedFullSnapshotClientIds.length;
	}

	if (
		totalDeletedChangeLogCount > 0 ||
		totalDeletedIdempotencyCount > 0 ||
		totalMarkedFullSnapshotDevices > 0
	) {
		maintenanceLogger.info(
			{
				organizationsProcessed: perOrgResults.length,
				totalDeletedChangeLogCount,
				totalDeletedIdempotencyCount,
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
		totalMarkedFullSnapshotDevices,
		failedOrganizationIds,
		perOrgResults,
	};
}
