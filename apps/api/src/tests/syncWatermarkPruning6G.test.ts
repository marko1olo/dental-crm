/**
 * syncWatermarkPruning6G.test.ts — Honest 6G PG18 Test Suite for H-67:
 * Watermark-safe TTL pruning of `sync_change_log`, `sync_idempotency_records`,
 * stale offline device handling (`sync_device_watermarks`), `FORCE RLS` isolation,
 * and `DaemonScheduler` integration under `DENTE_STRICT_TENANT_DB_TRAP=1`.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { asc, eq, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import {
	withSuperuserBypass,
	withTenantReadCtx,
	withTenantWriteCtx,
} from "../db/rls.js";
import {
	clinics,
	organizations,
	syncChangeLog,
	syncDeviceWatermarks,
	syncIdempotencyRecords,
	syncTombstones,
} from "../db/schema.js";
import { DaemonScheduler } from "../services/daemons/daemonScheduler.js";
import {
	discoverOrganizationsNeedingSyncMaintenance,
	pruneTenantSyncLogsInTx,
	runSyncWatermarkMaintenance,
} from "../services/sync/syncWatermarkMaintenanceService.js";
import { withTxLocalRlsTesterRole } from "./support/rlsTesterRole.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const NS = "syncWatermarkPruning6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const CLINIC_B = fixtureUuid(NS, 4);

const DAY_MS = 86_400_000;

async function insertChangeLogEntry(params: {
	organizationId: string;
	entityId: string;
	changedAt: Date;
}): Promise<bigint> {
	return withTenantWriteCtx(params.organizationId, async (tx) => {
		const [row] = await tx
			.insert(syncChangeLog)
			.values({
				organizationId: params.organizationId,
				entityKind: "patient",
				entityId: params.entityId,
				op: "upsert",
				changedAt: params.changedAt,
			})
			.returning({ seqId: syncChangeLog.seqId });
		if (!row) {
			throw new Error("Expected sync_change_log insert to return seqId");
		}
		return row.seqId;
	});
}

describe("H-67: Watermark-Safe Sync Change Log & Idempotency Pruning (6G PG18)", () => {
	let prevTrapEnv: string | undefined;

	before(async () => {
		prevTrapEnv = process.env.DENTE_STRICT_TENANT_DB_TRAP;
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withSuperuserBypass(async (tx) => {
			await tx
				.insert(organizations)
				.values([
					{
						id: ORG_A,
						name: "H-67 Watermark Org A",
						loginId: `h67-a-${ORG_A.slice(0, 8)}`,
						passwordHash: "synthetic-test-hash",
					},
					{
						id: ORG_B,
						name: "H-67 Watermark Org B",
						loginId: `h67-b-${ORG_B.slice(0, 8)}`,
						passwordHash: "synthetic-test-hash",
					},
				])
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_A,
					organizationId: ORG_A,
					name: "Клиника А (H-67)",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_B,
					organizationId: ORG_B,
					name: "Клиника Б (H-67)",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		if (prevTrapEnv === undefined) {
			delete process.env.DENTE_STRICT_TENANT_DB_TRAP;
		} else {
			process.env.DENTE_STRICT_TENANT_DB_TRAP = prevTrapEnv;
		}
	});

	it("1. Rejects unscoped raw db access when DENTE_STRICT_TENANT_DB_TRAP=1", async () => {
		await assert.rejects(
			async () => {
				await db.select({ id: syncChangeLog.id }).from(syncChangeLog).limit(1);
			},
			/StrictTenantDbTrap|tenant/i,
			"Unscoped db access MUST trap when DENTE_STRICT_TENANT_DB_TRAP=1",
		);
	});

	it("2. Prunes ONLY sync_change_log <= MIN(active watermarks) AND older than 7d TTL, while stale >30d device is excluded and marked for full snapshot", async () => {
		const now = new Date("2026-12-15T12:00:00.000Z");

		// Clean ORG_A sync tables for deterministic seq ordering
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.delete(syncChangeLog).where(eq(syncChangeLog.organizationId, ORG_A));
			await tx.delete(syncDeviceWatermarks).where(eq(syncDeviceWatermarks.organizationId, ORG_A));
			await tx.delete(syncIdempotencyRecords).where(eq(syncIdempotencyRecords.organizationId, ORG_A));
		});

		// Insert 6 monotonic sync_change_log rows:
		// s0 (12d old) -> below stale device C
		// s1 (10d old) -> <= device A floor (s3) AND >= 7d -> MUST DELETE
		// s2 (8d old)  -> <= device A floor (s3) AND >= 7d -> MUST DELETE
		// s3 (2d old)  -> == device A floor (s3), but ONLY 2d old (< 7d TTL) -> MUST SURVIVE
		// s4 (10d old) -> between A (s3) and B (s5) -> MUST SURVIVE (unpulled by A!)
		// s5 (10d old) -> == B watermark -> MUST SURVIVE
		// s6 (10d old) -> > B watermark -> MUST SURVIVE
		const s0 = await insertChangeLogEntry({
			organizationId: ORG_A,
			entityId: fixtureUuid(NS, 100),
			changedAt: new Date(now.getTime() - 12 * DAY_MS),
		});
		const s1 = await insertChangeLogEntry({
			organizationId: ORG_A,
			entityId: fixtureUuid(NS, 101),
			changedAt: new Date(now.getTime() - 10 * DAY_MS),
		});
		const s2 = await insertChangeLogEntry({
			organizationId: ORG_A,
			entityId: fixtureUuid(NS, 102),
			changedAt: new Date(now.getTime() - 8 * DAY_MS),
		});
		const s3 = await insertChangeLogEntry({
			organizationId: ORG_A,
			entityId: fixtureUuid(NS, 103),
			changedAt: new Date(now.getTime() - 2 * DAY_MS),
		});
		const s4 = await insertChangeLogEntry({
			organizationId: ORG_A,
			entityId: fixtureUuid(NS, 104),
			changedAt: new Date(now.getTime() - 10 * DAY_MS),
		});
		const s5 = await insertChangeLogEntry({
			organizationId: ORG_A,
			entityId: fixtureUuid(NS, 105),
			changedAt: new Date(now.getTime() - 10 * DAY_MS),
		});
		const s6 = await insertChangeLogEntry({
			organizationId: ORG_A,
			entityId: fixtureUuid(NS, 106),
			changedAt: new Date(now.getTime() - 10 * DAY_MS),
		});

		assert.ok(s0 < s1 && s1 < s2 && s2 < s3 && s3 < s4 && s4 < s5 && s5 < s6);

		// Register 3 devices:
		// - device-A (active, 1d ago): lastSyncedSeqId = s3 (simulating floor=50)
		// - device-B (active, 2h ago): lastSyncedSeqId = s5 (simulating 120)
		// - device-C (STALE, 35d ago): lastSyncedSeqId = s0 (must NOT block A & B, must be marked for full snapshot!)
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(syncDeviceWatermarks).values([
				{
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					clientId: "tablet-active-a",
					lastSyncedSeqId: s3,
					lastPullAt: new Date(now.getTime() - 1 * DAY_MS),
				},
				{
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					clientId: "desktop-active-b",
					lastSyncedSeqId: s5,
					lastPullAt: new Date(now.getTime() - 2 * 3_600_000),
				},
				{
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					clientId: "ipad-stale-c",
					lastSyncedSeqId: s0,
					lastPullAt: new Date(now.getTime() - 35 * DAY_MS),
				},
			]);

			// Seed ORG_B rows that must remain untouched by ORG_A maintenance
			const [orgBLogRow] = await tx
				.insert(syncChangeLog)
				.values({
					organizationId: ORG_B,
					entityKind: "patient",
					entityId: fixtureUuid(NS, 200),
					op: "upsert",
					changedAt: new Date(now.getTime() - 20 * DAY_MS),
				})
				.returning({ seqId: syncChangeLog.seqId });
			await tx.insert(syncDeviceWatermarks).values({
				organizationId: ORG_B,
				clinicId: CLINIC_B,
				clientId: "org-b-device",
				lastSyncedSeqId: orgBLogRow ? orgBLogRow.seqId : s6,
				lastPullAt: new Date(now.getTime() - 1 * DAY_MS),
			});
		});

		const result = await withTenantWriteCtx(ORG_A, (tx) =>
			pruneTenantSyncLogsInTx(tx, ORG_A, {
				now,
				changeLogTtlDays: 7,
				idempotencyTtlDays: 30,
				staleDeviceOfflineDays: 30,
				batchSize: 2, // force multi-batch keyset delete
			}),
		);

		assert.equal(result.activeDeviceCount, 2);
		assert.equal(result.staleDeviceCount, 1);
		assert.deepEqual(result.markedFullSnapshotClientIds, ["ipad-stale-c"]);
		assert.equal(result.safeMaxSeqId, s3.toString());
		assert.equal(result.deletedChangeLogCount, 3, "Exactly s0, s1, s2 must be deleted");
		assert.equal(result.changeLogBatches, 2, "batchSize=2 must execute 2 keyset batches for 3 rows");

		// Verify surviving ORG_A rows: s3 (too recent), s4..s6 (above active MIN s3)
		const remainingOrgA = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ seqId: syncChangeLog.seqId })
				.from(syncChangeLog)
				.where(eq(syncChangeLog.organizationId, ORG_A))
				.orderBy(asc(syncChangeLog.seqId)),
		);
		assert.deepEqual(
			remainingOrgA.map((r) => r.seqId),
			[s3, s4, s5, s6],
		);

		// Verify stale device C was reset to canonical full-snapshot cursor (lastSyncedSeqId = 0, rowVersion = 2)
		const watermarksAfter = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(syncDeviceWatermarks)
				.where(eq(syncDeviceWatermarks.organizationId, ORG_A)),
		);
		const staleC = watermarksAfter.find((w) => w.clientId === "ipad-stale-c");
		const activeA = watermarksAfter.find((w) => w.clientId === "tablet-active-a");
		assert.ok(staleC);
		assert.equal(staleC.lastSyncedSeqId, 0n);
		assert.equal(staleC.rowVersion, 2);
		assert.equal(activeA?.lastSyncedSeqId, s3);

		// Verify ORG_B rows were completely untouched
		const orgBLogs = await withTenantReadCtx(ORG_B, (tx) =>
			tx.select({ id: syncChangeLog.id }).from(syncChangeLog).where(eq(syncChangeLog.organizationId, ORG_B)),
		);
		assert.equal(orgBLogs.length, 1, "ORG_B sync_change_log MUST remain untouched");

		// Idempotency of second run: 0 rows deleted, stale device C rowVersion stays 2
		const secondRun = await withTenantWriteCtx(ORG_A, (tx) =>
			pruneTenantSyncLogsInTx(tx, ORG_A, {
				now,
				changeLogTtlDays: 7,
				staleDeviceOfflineDays: 30,
			}),
		);
		assert.equal(secondRun.deletedChangeLogCount, 0);
		const staleCAfterSecond = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ rowVersion: syncDeviceWatermarks.rowVersion })
				.from(syncDeviceWatermarks)
				.where(eq(syncDeviceWatermarks.clientId, "ipad-stale-c")),
		);
		assert.equal(staleCAfterSecond[0]?.rowVersion, 2);
	});

	it("3. Cleans expired sync_idempotency_records in keyset batches and preserves fresh records", async () => {
		const now = new Date("2026-12-15T12:00:00.000Z");

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.delete(syncIdempotencyRecords).where(eq(syncIdempotencyRecords.organizationId, ORG_A));

			const expiredRows = Array.from({ length: 5 }, (_, idx) => ({
				organizationId: ORG_A,
				idempotencyKey: `expired-key-${idx}`,
				payloadHash: `hash-exp-${idx}`,
				entityKind: "patient" as const,
				entityId: fixtureUuid(NS, 300 + idx),
				action: "upsert",
				createdAt: new Date(now.getTime() - (31 + idx) * DAY_MS),
				updatedAt: new Date(now.getTime() - (31 + idx) * DAY_MS),
			}));

			const freshRows = Array.from({ length: 2 }, (_, idx) => ({
				organizationId: ORG_A,
				idempotencyKey: `fresh-key-${idx}`,
				payloadHash: `hash-fresh-${idx}`,
				entityKind: "visit" as const,
				entityId: fixtureUuid(NS, 400 + idx),
				action: "upsert",
				createdAt: new Date(now.getTime() - (5 + idx) * DAY_MS),
				updatedAt: new Date(now.getTime() - (5 + idx) * DAY_MS),
			}));

			await tx.insert(syncIdempotencyRecords).values([...expiredRows, ...freshRows]);
		});

		// Also insert an expired record in ORG_B to verify FORCE RLS isolation
		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx
				.insert(syncIdempotencyRecords)
				.values({
					organizationId: ORG_B,
					idempotencyKey: "org-b-expired-key",
					payloadHash: "hash-b",
					entityKind: "patient",
					entityId: fixtureUuid(NS, 450),
					action: "upsert",
					createdAt: new Date(now.getTime() - 45 * DAY_MS),
					updatedAt: new Date(now.getTime() - 45 * DAY_MS),
				})
				.onConflictDoNothing();
		});

		const res = await runSyncWatermarkMaintenance({
			organizationId: ORG_A,
			now,
			idempotencyTtlDays: 30,
			batchSize: 2,
		});

		assert.equal(res.organizationsProcessed, 1);
		assert.equal(res.totalDeletedIdempotencyCount, 5);
		assert.equal(res.perOrgResults[0]?.idempotencyBatches, 3);

		const remainingA = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ key: syncIdempotencyRecords.idempotencyKey })
				.from(syncIdempotencyRecords)
				.where(eq(syncIdempotencyRecords.organizationId, ORG_A))
				.orderBy(asc(syncIdempotencyRecords.idempotencyKey)),
		);
		assert.deepEqual(
			remainingA.map((r) => r.key),
			["fresh-key-0", "fresh-key-1"],
		);

		const remainingB = await withTenantReadCtx(ORG_B, (tx) =>
			tx
				.select({ key: syncIdempotencyRecords.idempotencyKey })
				.from(syncIdempotencyRecords)
				.where(eq(syncIdempotencyRecords.organizationId, ORG_B)),
		);
		assert.equal(remainingB.length, 1);
		assert.equal(remainingB[0]?.key, "org-b-expired-key");
	});

	it("4. Enforces FORCE RLS cross-tenant isolation under non-bypass PG18 role & executes via DaemonScheduler", async () => {
		const syncTables = [
			"sync_device_watermarks",
			"sync_change_log",
			"sync_idempotency_records",
		] as const;

		// Positive control: ORG_A sees its own watermarks & logs under tx-local non-superuser role
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: syncTables },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				assert.ok(
					(
						await tx
							.select({ id: syncDeviceWatermarks.id })
							.from(syncDeviceWatermarks)
							.where(eq(syncDeviceWatermarks.organizationId, ORG_A))
					).length >= 1,
				);
			},
		);

		// Empty tenant context fails closed (0 rows)
		await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: syncTables },
			async (tx) => {
				assert.equal(
					(
						await tx
							.select({ id: syncDeviceWatermarks.id })
							.from(syncDeviceWatermarks)
							.where(eq(syncDeviceWatermarks.organizationId, ORG_A))
					).length,
					0,
				);
			},
		);

		// Under ORG_B RLS context, querying ORG_A rows MUST yield 0 rows
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: syncTables },
			async (tx) => {
				const leakedWatermarks = await tx
					.select({ id: syncDeviceWatermarks.id })
					.from(syncDeviceWatermarks)
					.where(eq(syncDeviceWatermarks.organizationId, ORG_A));
				const leakedLogs = await tx
					.select({ id: syncChangeLog.id })
					.from(syncChangeLog)
					.where(eq(syncChangeLog.organizationId, ORG_A));
				assert.equal(leakedWatermarks.length, 0);
				assert.equal(leakedLogs.length, 0);
			},
		);

		// DaemonScheduler integration runs cleanly for ORG_B (deleting its 20d log & 45d idempotency record)
		const schedulerNow = new Date("2026-12-15T12:00:00.000Z");
		const scheduler = new DaemonScheduler({
			organizationId: ORG_B,
			enableZtlLookAhead: false,
			enableEmrSavior: false,
			enableSanpinAndInventory: false,
			enableWeeklyRetention: false,
			enableMdlpOutbox: false,
			enableRevenueAutopilot: false,
			enableSyncWatermarkMaintenance: true,
			nowProvider: () => schedulerNow,
		});

		const summary = await scheduler.triggerSyncWatermarkMaintenance({ now: schedulerNow });
		assert.equal(summary.organizationsProcessed, 1);
		assert.equal(summary.totalDeletedChangeLogCount, 1);
		assert.equal(summary.totalDeletedIdempotencyCount, 1);

		// Also verify periodic checkAndRunJobs triggers maintenance without breaking 9-job registry
		assert.equal(scheduler.jobs.length, 9);
		await scheduler.checkAndRunJobs(new Date("2026-12-15T13:30:00.000Z"));
	});

	it("5. Watermark-safe sync_tombstones TTL pruning retains unpulled seq_id, respects active lastPullAt & seq=0, prunes expired in bounded batches, and isolates tenants", async () => {
		const now = new Date("2026-12-28T12:00:00.000Z");
		const oldDeletedAt = new Date(now.getTime() - 200 * DAY_MS);
		const freshDeletedAt = new Date(now.getTime() - 10 * DAY_MS);

		const tSafeOldNullSeq1 = fixtureUuid(NS, 501);
		const tSafeOldNullSeq2 = fixtureUuid(NS, 502);
		const tSafeOldSyncedSeq = fixtureUuid(NS, 503);
		const tProtectFutureSeq = fixtureUuid(NS, 504);
		const tProtectFresh = fixtureUuid(NS, 505);
		const tOrgBOld = fixtureUuid(NS, 506);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.delete(syncTombstones).where(eq(syncTombstones.organizationId, ORG_A));
			await tx.delete(syncDeviceWatermarks).where(eq(syncDeviceWatermarks.organizationId, ORG_A));
			await tx.insert(syncTombstones).values([
				{
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					entityKind: "patient",
					entityId: tSafeOldNullSeq1,
					seqId: null,
					deletedAt: new Date(oldDeletedAt.getTime() - 2 * DAY_MS),
				},
				{
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					entityKind: "patient",
					entityId: tSafeOldNullSeq2,
					seqId: null,
					deletedAt: new Date(oldDeletedAt.getTime() - 1 * DAY_MS),
				},
				{
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					entityKind: "visit",
					entityId: tSafeOldSyncedSeq,
					seqId: 50n,
					deletedAt: oldDeletedAt,
				},
				{
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					entityKind: "visit",
					entityId: tProtectFutureSeq,
					seqId: 120n,
					deletedAt: oldDeletedAt,
				},
				{
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					entityKind: "payment",
					entityId: tProtectFresh,
					seqId: 10n,
					deletedAt: freshDeletedAt,
				},
			]);
		});

		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.delete(syncTombstones).where(eq(syncTombstones.organizationId, ORG_B));
			await tx.delete(syncDeviceWatermarks).where(eq(syncDeviceWatermarks.organizationId, ORG_B));
			await tx.insert(syncTombstones).values({
				organizationId: ORG_B,
				clinicId: CLINIC_B,
				entityKind: "patient",
				entityId: tOrgBOld,
				seqId: null,
				deletedAt: new Date(oldDeletedAt.getTime() - 5 * DAY_MS),
			});
		});

		// Negative 5a: Active device still at seq=0 MUST protect 100% of ORG_A tombstones.
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(syncDeviceWatermarks).values({
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				clientId: "tablet-init-zero",
				lastSyncedSeqId: 0n,
				lastPullAt: new Date(now.getTime() - 1 * DAY_MS),
			});
		});
		const zeroSeqRun = await runSyncWatermarkMaintenance({
			organizationId: ORG_A,
			now,
			tombstoneTtlDays: 180,
			batchSize: 2,
		});
		assert.equal(zeroSeqRun.totalDeletedTombstoneCount, 0, "seq=0 active device must block tombstone pruning");

		// Negative 5b: Protected offsite device with lastPullAt older than 200d (210d) MUST retain 200d null-seq rows.
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.delete(syncDeviceWatermarks).where(eq(syncDeviceWatermarks.organizationId, ORG_A));
			await tx.insert(syncDeviceWatermarks).values({
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				clientId: "offsite_cloud_backup:slow-link",
				lastSyncedSeqId: 100n,
				lastPullAt: new Date(now.getTime() - 210 * DAY_MS),
			});
		});
		const oldPullRun = await runSyncWatermarkMaintenance({
			organizationId: ORG_A,
			now,
			tombstoneTtlDays: 180,
			offsiteMaxRetentionDays: 365,
			batchSize: 2,
		});
		assert.equal(oldPullRun.totalDeletedTombstoneCount, 0, "Active device lastPullAt=210d ago must hold 200d tombstones");

		// Positive 5c: Active device pulled 1d ago at seq=100 -> deletes ONLY the 3 expired tombstones
		// (2 null-seq + seq=50) in 2 bounded batches (batchSize=2); retains seq=120 (>100) and fresh (10d).
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.update(syncDeviceWatermarks)
				.set({
					lastSyncedSeqId: 100n,
					lastPullAt: new Date(now.getTime() - 1 * DAY_MS),
				})
				.where(eq(syncDeviceWatermarks.organizationId, ORG_A));
		});
		const discovered = await discoverOrganizationsNeedingSyncMaintenance({
			now,
			tombstoneTtlDays: 180,
		});
		assert.equal(discovered.includes(ORG_A), true);
		assert.equal(discovered.includes(ORG_B), true);

		const pruneRes = await runSyncWatermarkMaintenance({
			organizationId: ORG_A,
			now,
			tombstoneTtlDays: 180,
			batchSize: 2,
		});
		assert.equal(pruneRes.totalDeletedTombstoneCount, 3, "Must delete 2 null-seq + 1 synced old tombstone");
		assert.equal(pruneRes.perOrgResults[0]?.tombstoneBatches, 2, "batchSize=2 must take 2 batches for 3 rows");

		const survivorsA = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ entityId: syncTombstones.entityId })
				.from(syncTombstones)
				.where(eq(syncTombstones.organizationId, ORG_A))
				.orderBy(asc(syncTombstones.entityId)),
		);
		assert.deepEqual(
			survivorsA.map((r) => r.entityId),
			[tProtectFutureSeq, tProtectFresh].sort(),
			"Future seq_id (>100) and fresh (<180d) tombstones must survive",
		);

		// Tenant isolation 5d: ORG_B expired tombstone must remain untouched by ORG_A cleanup.
		const survivorsB = await withTenantReadCtx(ORG_B, (tx) =>
			tx
				.select({ entityId: syncTombstones.entityId })
				.from(syncTombstones)
				.where(eq(syncTombstones.organizationId, ORG_B)),
		);
		assert.deepEqual(survivorsB.map((r) => r.entityId), [tOrgBOld]);

		// Orphan cleanup 5e: ORG_B (0 devices) prunes its expired >180d tombstone cleanly.
		const orphanRes = await runSyncWatermarkMaintenance({
			organizationId: ORG_B,
			now,
			tombstoneTtlDays: 180,
			orphanTombstoneTtlDays: 180,
			batchSize: 2,
		});
		assert.equal(orphanRes.totalDeletedTombstoneCount, 1);

		const remainingB = await withTenantReadCtx(ORG_B, (tx) =>
			tx.select({ id: syncTombstones.id }).from(syncTombstones).where(eq(syncTombstones.organizationId, ORG_B)),
		);
		assert.equal(remainingB.length, 0);
	});
});
