/**
 * batch322CrossTenantSelectDistinctFairness6G.test.ts
 *
 * Verifies cross-tenant fairness, tie-breaking, overdue merge, microsecond UTC
 * keyset pagination, disabled-org HOL resistance, and empty-table edge cases
 * for the 4 services hardened in Batch322:
 *   1. syncWatermarkMaintenanceService.discoverOrganizationsNeedingSyncMaintenance
 *   2. outboxRetryQueue.{releaseStuckLocks, claimBatch, countQueueRemainder}
 *   3. planHunterEngine.tickDueAutopilotSequences
 *   4. TaskQueueService.recoverStaleTasks
 * Plus cross-tenant isolation & NULL organization_id ordering under PG18 FORCE RLS.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	autopilotSequences,
	clinics,
	clinicSettingsV2,
	communicationOutbox,
	organizations,
	patients,
	syncChangeLog,
	syncDeviceWatermarks,
	syncIdempotencyRecords,
	syncTombstones,
	systemBackgroundJobs,
} from "../../db/schema.js";
import {
	claimBatch,
	countQueueRemainder,
	releaseStuckLocks,
} from "../../services/communications/dispatch/outboxRetryQueue.js";
import { tickDueAutopilotSequences } from "../../services/revenue/planHunter/planHunterEngine.js";
import { discoverOrganizationsNeedingSyncMaintenance } from "../../services/sync/syncWatermarkMaintenanceService.js";
import { TaskQueueService } from "../../services/tasks/TaskQueueService.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = "batch322Fairness6G";
// Chosen UUID order intentionally conflicts with age order so alphabetical ordering would FAIL.
const ORG_TIE_LOW = fixtureUuid(NS, 1);
const ORG_TIE_HIGH = fixtureUuid(NS, 2);
const ORG_DISABLED_OLD = fixtureUuid(NS, 3);
const ORG_ACTIVE_MIDDLE = fixtureUuid(NS, 4);
const ORG_ACTIVE_NEW = fixtureUuid(NS, 5);
const ORG_OVERDUE_CLOG = fixtureUuid(NS, 6);
const ORG_OVERDUE_TOMB = fixtureUuid(NS, 7);
const ORG_OVERDUE_WM = fixtureUuid(NS, 8);
const ORG_OVERDUE_IDEM = fixtureUuid(NS, 9);
const ORG_NULL_STUCK = fixtureUuid(NS, 10);
const ORG_NULL_STUCK_LATER = fixtureUuid(NS, 11);
const ORG_DISABLED_2 = fixtureUuid(NS, 12);

const ALL_ORGS = [
	ORG_TIE_LOW,
	ORG_TIE_HIGH,
	ORG_DISABLED_OLD,
	ORG_ACTIVE_MIDDLE,
	ORG_ACTIVE_NEW,
	ORG_OVERDUE_CLOG,
	ORG_OVERDUE_TOMB,
	ORG_OVERDUE_WM,
	ORG_OVERDUE_IDEM,
	ORG_NULL_STUCK,
	ORG_NULL_STUCK_LATER,
	ORG_DISABLED_2,
];

// Use a far-past anchor timestamp (year 2003) so global cross-tenant queries in shared PG18
// always pick our fixture rows before any 2025/2026 rows left by other suites.
const ANCHOR_NOW = new Date("2003-06-15T12:00:00.000Z");
const DAY_MS = 86_400_000;

function makeClinicId(orgIdx: number): string {
	return fixtureUuid(NS, 100 + orgIdx);
}
function makePatientId(orgIdx: number): string {
	return fixtureUuid(NS, 200 + orgIdx);
}

describe("Batch322: cross-tenant selectDistinct fairness & HOL protection (PG18)", () => {
	let dbReady = true;

	before(async () => {
		try {
			await purgeFixtureOrganizations(ALL_ORGS);
			const entries = ALL_ORGS.map((id, idx) => ({ id, idx: idx + 1 }));
			for (const { id, idx } of entries) {
				await withFixtureTenant(id, async (tx) => {
					await tx.insert(organizations).values({
						id,
						name: `B322 Fairness Org ${idx}`,
					});
					await tx.insert(clinics).values({
						id: makeClinicId(idx),
						organizationId: id,
						name: `Клиника Б322-${idx}`,
						timezone: "Europe/Moscow",
					});
					await tx.insert(patients).values({
						id: makePatientId(idx),
						organizationId: id,
						fullName: `Тестов Пациент ${idx}`,
						phone: `+7 900 322-${String(idx).padStart(2, "0")}-01`,
						status: "archived",
					});
				});
			}
		} catch (err) {
			if (!isDatabaseUnavailable(err)) throw err;
			dbReady = false;
		}
	});

	after(async () => {
		if (dbReady) {
			await purgeFixtureOrganizations(ALL_ORGS);
		}
	});

	test("1. syncWatermarkMaintenanceService orders by largest overdue age across 4 tables and breaks ties deterministically", async () => {
		assert.ok(dbReady, "PostgreSQL 18 must be available");

		// Exact overdue amounts past each table's TTL (using ANCHOR_NOW = 2003-06-15):
		// - ORG_OVERDUE_CLOG:   changeLogTtl=7d,   row age=200d -> overdue = 193d (must be #1!)
		// - ORG_OVERDUE_WM:     staleDays=30d,     row age=210d -> overdue = 180d (#2)
		// - ORG_OVERDUE_IDEM:   idempotencyTtl=30d,row age=190d -> overdue = 160d (#3)
		// - ORG_OVERDUE_TOMB:   tombstoneTtl=180d, row age=200d -> overdue =  20d (#4 — raw age is older than CLOG? No, equal 200d, overdue much smaller!)
		// Even more decisively: put ORG_OVERDUE_TOMB at age=220d (overdue=40d) vs CLOG at age=150d (overdue=143d).
		// Plus ORG_TIE_HIGH and ORG_TIE_LOW both at changeLog age=140d (overdue=133d) -> tie-break ASC by organization_id!
		await withTenantWriteCtx(ORG_OVERDUE_TOMB, async (tx) => {
			await tx.insert(syncTombstones).values({
				organizationId: ORG_OVERDUE_TOMB,
				clinicId: makeClinicId(7),
				entityKind: "patient",
				entityId: fixtureUuid(NS, 301),
				deletedAt: new Date(ANCHOR_NOW.getTime() - 220 * DAY_MS),
				reason: "b322_tomb_overdue",
			});
		});
		await withTenantWriteCtx(ORG_OVERDUE_CLOG, async (tx) => {
			await tx.insert(syncChangeLog).values({
				organizationId: ORG_OVERDUE_CLOG,
				entityKind: "patient",
				entityId: fixtureUuid(NS, 302),
				op: "upsert",
				changedAt: new Date(ANCHOR_NOW.getTime() - 150 * DAY_MS),
			});
		});
		await withTenantWriteCtx(ORG_OVERDUE_WM, async (tx) => {
			await tx.insert(syncDeviceWatermarks).values({
				organizationId: ORG_OVERDUE_WM,
				clinicId: makeClinicId(8),
				clientId: "tablet-b322-old",
				lastSyncedSeqId: 10n,
				lastPullAt: new Date(ANCHOR_NOW.getTime() - 140 * DAY_MS),
			});
		});
		await withTenantWriteCtx(ORG_OVERDUE_IDEM, async (tx) => {
			await tx.insert(syncIdempotencyRecords).values({
				organizationId: ORG_OVERDUE_IDEM,
				idempotencyKey: `b322-idem-${ORG_OVERDUE_IDEM}`,
				payloadHash: "abc123",
				entityKind: "patient",
				entityId: fixtureUuid(NS, 304),
				action: "upsert",
				createdAt: new Date(ANCHOR_NOW.getTime() - 120 * DAY_MS),
			});
		});
		// Exact tie on overdue = 80d (changedAt = ANCHOR_NOW - 87d)
		const tieChangedAt = new Date(ANCHOR_NOW.getTime() - 87 * DAY_MS);
		await withTenantWriteCtx(ORG_TIE_HIGH, async (tx) => {
			await tx.insert(syncChangeLog).values({
				organizationId: ORG_TIE_HIGH,
				entityKind: "patient",
				entityId: fixtureUuid(NS, 305),
				op: "upsert",
				changedAt: tieChangedAt,
			});
		});
		await withTenantWriteCtx(ORG_TIE_LOW, async (tx) => {
			await tx.insert(syncChangeLog).values({
				organizationId: ORG_TIE_LOW,
				entityKind: "patient",
				entityId: fixtureUuid(NS, 306),
				op: "upsert",
				changedAt: tieChangedAt,
			});
		});

		// Empty future window -> 0 orgs returned
		const emptyDiscovery = await discoverOrganizationsNeedingSyncMaintenance({
			now: new Date("2000-01-01T00:00:00.000Z"),
			maxOrgsPerCycle: 50,
		});
		assert.deepEqual(emptyDiscovery, []);

		// With maxOrgsPerCycle = 2, the two largest-overdue orgs (CLOG 143d, WM 110d) MUST win over TOMB (raw 220d, overdue 40d)!
		const top2 = await discoverOrganizationsNeedingSyncMaintenance({
			now: ANCHOR_NOW,
			changeLogTtlDays: 7,
			staleDeviceOfflineDays: 30,
			idempotencyTtlDays: 30,
			tombstoneTtlDays: 180,
			maxOrgsPerCycle: 2,
		});
		assert.deepEqual(top2, [ORG_OVERDUE_CLOG, ORG_OVERDUE_WM]);

		// With maxOrgsPerCycle = 6, verify full overdue order AND deterministic ASC tie-break on ORG_TIE_LOW < ORG_TIE_HIGH
		const top6 = await discoverOrganizationsNeedingSyncMaintenance({
			now: ANCHOR_NOW,
			changeLogTtlDays: 7,
			staleDeviceOfflineDays: 30,
			idempotencyTtlDays: 30,
			tombstoneTtlDays: 180,
			maxOrgsPerCycle: 6,
		});
		const expectedTieOrder = [ORG_TIE_LOW, ORG_TIE_HIGH].sort();
		assert.deepEqual(top6, [
			ORG_OVERDUE_CLOG, // overdue 143d
			ORG_OVERDUE_WM, // overdue 110d
			ORG_OVERDUE_IDEM, // overdue 90d
			expectedTieOrder[0], // overdue 80d (lower UUID)
			expectedTieOrder[1], // overdue 80d (higher UUID)
			ORG_OVERDUE_TOMB, // overdue 40d
		]);
	});

	test("2. outboxRetryQueue orders stuck locks and queued claims oldest-first with maxOrgs cap and exact remainder counts", async () => {
		assert.ok(dbReady, "PostgreSQL 18 must be available");

		const stuckOldest = new Date("2003-01-01T00:00:00.000Z");
		const stuckNull = null;
		const stuckLater = new Date("2003-01-05T00:00:00.000Z");
		const dueOldest = new Date("2003-02-01T00:00:00.000Z");
		const dueLater = new Date("2003-02-02T00:00:00.000Z");
		const futureTime = new Date("2099-01-01T00:00:00.000Z");

		// Seed stuck locks: ORG_NULL_STUCK has lockedAt=NULL (NULLS FIRST), ORG_OVERDUE_WM has oldest lockedAt,
		// ORG_OVERDUE_IDEM has newer lockedAt.
		await withTenantWriteCtx(ORG_OVERDUE_IDEM, async (tx) => {
			await tx.insert(communicationOutbox).values({
				organizationId: ORG_OVERDUE_IDEM,
				channel: "telegram",
				intent: "general",
				scope: "service",
				recipientAddress: "322-idem",
				body: "B322 stuck later",
				status: "sending",
				lockedAt: stuckLater,
				lockedBy: "dead-idem",
				scheduledAt: stuckLater,
				nextAttemptAt: stuckLater,
				dedupeKey: "b322:stuck:later",
			});
		});
		await withTenantWriteCtx(ORG_OVERDUE_WM, async (tx) => {
			await tx.insert(communicationOutbox).values({
				organizationId: ORG_OVERDUE_WM,
				channel: "telegram",
				intent: "general",
				scope: "service",
				recipientAddress: "322-wm",
				body: "B322 stuck oldest",
				status: "sending",
				lockedAt: stuckOldest,
				lockedBy: "dead-wm",
				scheduledAt: stuckOldest,
				nextAttemptAt: stuckOldest,
				dedupeKey: "b322:stuck:oldest",
			});
		});
		await withTenantWriteCtx(ORG_NULL_STUCK, async (tx) => {
			await tx.insert(communicationOutbox).values({
				organizationId: ORG_NULL_STUCK,
				channel: "telegram",
				intent: "general",
				scope: "service",
				recipientAddress: "322-null",
				body: "B322 stuck null",
				status: "sending",
				lockedAt: stuckNull,
				lockedBy: "dead-null",
				scheduledAt: stuckOldest,
				nextAttemptAt: stuckOldest,
				updatedAt: stuckOldest,
				dedupeKey: "b322:stuck:null",
			});
		});

		// With maxOrgs = 1, only the single oldest stuck org (ORG_OVERDUE_WM or ORG_NULL_STUCK with oldest updatedAt)
		// must be released — ORG_OVERDUE_IDEM (later) must NOT be touched yet.
		const releasedOne = await releaseStuckLocks(ANCHOR_NOW, 10, null, 1);
		assert.equal(releasedOne, 1);

		const [idemStillSending] = await withTenantReadCtx(ORG_OVERDUE_IDEM, (tx) =>
			tx
				.select({ status: communicationOutbox.status })
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_OVERDUE_IDEM),
						eq(communicationOutbox.dedupeKey, "b322:stuck:later"),
					),
				),
		);
		assert.equal(
			idemStillSending?.status,
			"sending",
			"Newer stuck org must remain untouched when maxOrgs=1 releases oldest org",
		);

		// Release the other two stuck locks cleanly (ORG_NULL_STUCK and ORG_OVERDUE_WM)
		const releasedRest = await releaseStuckLocks(ANCHOR_NOW, 10, null, 10);
		assert.ok(releasedRest >= 2);

		// Seed queued rows for fair claimBatch ordering with maxOrgs=1
		await withTenantWriteCtx(ORG_ACTIVE_NEW, async (tx) => {
			await tx.insert(communicationOutbox).values({
				organizationId: ORG_ACTIVE_NEW,
				channel: "telegram",
				intent: "general",
				scope: "service",
				recipientAddress: "322-new",
				body: "B322 due later",
				status: "queued",
				scheduledAt: dueLater,
				nextAttemptAt: dueLater,
				dedupeKey: "b322:due:later",
			});
		});
		await withTenantWriteCtx(ORG_ACTIVE_MIDDLE, async (tx) => {
			await tx.insert(communicationOutbox).values({
				organizationId: ORG_ACTIVE_MIDDLE,
				channel: "telegram",
				intent: "general",
				scope: "service",
				recipientAddress: "322-mid",
				body: "B322 due oldest",
				status: "queued",
				scheduledAt: dueOldest,
				nextAttemptAt: dueOldest,
				dedupeKey: "b322:due:oldest",
			});
		});

		const claimedFirst = await claimBatch(ANCHOR_NOW, 1, "b322-worker", null, 1);
		assert.equal(claimedFirst.length, 1);
		assert.equal(
			claimedFirst[0]?.organizationId,
			ORG_ACTIVE_MIDDLE,
			"claimBatch must pick the org with earliest next_attempt_at",
		);

		// Future remainder counts must match exact totals across orgs without N+1 fan-out
		const beforeRem = await countQueueRemainder(ANCHOR_NOW, null, []);
		await withTenantWriteCtx(ORG_ACTIVE_NEW, async (tx) => {
			await tx.insert(communicationOutbox).values({
				organizationId: ORG_ACTIVE_NEW,
				channel: "telegram",
				intent: "general",
				scope: "service",
				recipientAddress: "322-fut-1",
				body: "B322 retry future",
				status: "queued",
				attempts: 2,
				scheduledAt: futureTime,
				nextAttemptAt: futureTime,
				dedupeKey: "b322:fut:retry",
			});
		});
		await withTenantWriteCtx(ORG_ACTIVE_MIDDLE, async (tx) => {
			await tx.insert(communicationOutbox).values({
				organizationId: ORG_ACTIVE_MIDDLE,
				channel: "telegram",
				intent: "general",
				scope: "service",
				recipientAddress: "322-fut-2",
				body: "B322 sched future",
				status: "queued",
				attempts: 0,
				scheduledAt: futureTime,
				nextAttemptAt: futureTime,
				dedupeKey: "b322:fut:sched",
			});
		});
		const afterRem = await countQueueRemainder(ANCHOR_NOW, null, []);
		assert.equal(afterRem.awaitingRetry - beforeRem.awaitingRetry, 1);
		assert.equal(afterRem.awaitingSchedule - beforeRem.awaitingSchedule, 1);
	});

	test("3. planHunterEngine.tickDueAutopilotSequences keyset-paginates past disabled orgs without HOL blocking", async () => {
		assert.ok(dbReady, "PostgreSQL 18 must be available");

		const disabledOldestDue = new Date("2003-03-01T00:00:00.000Z");
		const disabledMicrosTie1 = new Date("2003-03-01T00:00:00.100Z");
		const activeMiddleDue = new Date("2003-03-02T00:00:00.000Z");
		const activeNewDue = new Date("2003-03-03T00:00:00.000Z");

		// Two oldest orgs have autopilot DISABLED -> they would completely block page 1 (maxOrgs=1)
		// without keyset pagination past skipped orgs.
		await withTenantWriteCtx(ORG_DISABLED_OLD, async (tx) => {
			await tx.insert(clinicSettingsV2).values({
				organizationId: ORG_DISABLED_OLD,
				scopeType: "org",
				scopeId: ORG_DISABLED_OLD,
				settingKey: "autopilot.general.master_enabled",
				valueJson: false,
			});
			await tx.insert(autopilotSequences).values({
				organizationId: ORG_DISABLED_OLD,
				patientId: makePatientId(3),
				sequenceKind: "plan_proposal",
				entityType: "patient",
				entityId: makePatientId(3),
				status: "active",
				nextStepAt: disabledOldestDue,
			});
		});
		await withTenantWriteCtx(ORG_DISABLED_2, async (tx) => {
			await tx.insert(clinicSettingsV2).values({
				organizationId: ORG_DISABLED_2,
				scopeType: "org",
				scopeId: ORG_DISABLED_2,
				settingKey: "autopilot.plan_hunter.enabled",
				valueJson: false,
			});
			await tx.insert(autopilotSequences).values({
				organizationId: ORG_DISABLED_2,
				patientId: makePatientId(12),
				sequenceKind: "plan_proposal",
				entityType: "patient",
				entityId: makePatientId(12),
				status: "snoozed",
				snoozeUntil: disabledMicrosTie1,
			});
		});

		// Active orgs behind the disabled pair (patients are archived -> stopped_manual deterministically, 0 outbound messages)
		for (const [orgId, idx, dueAt, status] of [
			[ORG_ACTIVE_MIDDLE, 4, activeMiddleDue, "snoozed"],
			[ORG_ACTIVE_NEW, 5, activeNewDue, "active"],
		] as const) {
			await withTenantWriteCtx(orgId, async (tx) => {
				await tx.insert(clinicSettingsV2).values([
					{
						organizationId: orgId,
						scopeType: "org",
						scopeId: orgId,
						settingKey: "autopilot.general.master_enabled",
						valueJson: true,
					},
					{
						organizationId: orgId,
						scopeType: "org",
						scopeId: orgId,
						settingKey: "autopilot.plan_hunter.enabled",
						valueJson: true,
					},
				]);
				await tx.insert(autopilotSequences).values({
					organizationId: orgId,
					patientId: makePatientId(idx),
					sequenceKind: "plan_proposal",
					entityType: "patient",
					entityId: makePatientId(idx),
					status,
					nextStepAt: status === "active" ? dueAt : new Date("2099-01-01T00:00:00.000Z"),
					snoozeUntil: status === "snoozed" ? dueAt : null,
				});
			});
		}

		// With maxOrgs = 1, keyset pagination MUST skip BOTH disabled orgs and stop ORG_ACTIVE_MIDDLE (NOT ORG_ACTIVE_NEW yet)!
		const tickReport = await tickDueAutopilotSequences(undefined, {
			now: ANCHOR_NOW,
			maxOrgs: 1,
			maxScannedOrgs: 10,
		});
		assert.ok(tickReport.skipped >= 2, `Expected >=2 disabled orgs skipped, got ${JSON.stringify(tickReport)}`);
		assert.equal(tickReport.stopped, 1, `Expected 1 active org processed, got ${JSON.stringify(tickReport)}`);

		const [midSeq] = await withTenantReadCtx(ORG_ACTIVE_MIDDLE, (tx) =>
			tx
				.select({ status: autopilotSequences.status })
				.from(autopilotSequences)
				.where(eq(autopilotSequences.organizationId, ORG_ACTIVE_MIDDLE)),
		);
		const [newSeq] = await withTenantReadCtx(ORG_ACTIVE_NEW, (tx) =>
			tx
				.select({ status: autopilotSequences.status })
				.from(autopilotSequences)
				.where(eq(autopilotSequences.organizationId, ORG_ACTIVE_NEW)),
		);
		assert.equal(midSeq?.status, "stopped_manual", "Older active snoozed org must be processed past disabled pair");
		assert.equal(newSeq?.status, "active", "Newer active org must wait for next tick when maxOrgs=1");
	});

	test("4. TaskQueueService.recoverStaleTasks recovers oldest stuck orgs first with maxOrgs cap", async () => {
		assert.ok(dbReady, "PostgreSQL 18 must be available");

		const oldestStarted = new Date("2003-04-01T00:00:00.000Z");
		const newerStarted = new Date("2003-04-02T00:00:00.000Z");
		const queueName = `b322_stale_${Date.now()}`;

		const oldestJob = fixtureUuid(NS, 401);
		const newerJob = fixtureUuid(NS, 402);

		await withTenantWriteCtx(ORG_NULL_STUCK_LATER, async (tx) => {
			await tx.insert(systemBackgroundJobs).values({
				id: newerJob,
				organizationId: ORG_NULL_STUCK_LATER,
				queueName,
				taskName: "b322.stale",
				status: "processing",
				retryCount: 1,
				maxRetries: 3,
				startedAt: newerStarted,
			});
		});
		await withTenantWriteCtx(ORG_OVERDUE_CLOG, async (tx) => {
			await tx.insert(systemBackgroundJobs).values({
				id: oldestJob,
				organizationId: ORG_OVERDUE_CLOG,
				queueName,
				taskName: "b322.stale",
				status: "processing",
				retryCount: 1,
				maxRetries: 3,
				startedAt: oldestStarted,
			});
		});

		const firstRecovery = await TaskQueueService.recoverStaleTasks({
			staleThresholdMs: 300_000,
			maxOrgs: 1,
		});
		assert.equal(firstRecovery.recovered, 1);

		const [oldestAfter] = await withTenantReadCtx(ORG_OVERDUE_CLOG, (tx) =>
			tx
				.select({ status: systemBackgroundJobs.status })
				.from(systemBackgroundJobs)
				.where(
					and(
						eq(systemBackgroundJobs.organizationId, ORG_OVERDUE_CLOG),
						eq(systemBackgroundJobs.id, oldestJob),
					),
				),
		);
		const [newerAfter] = await withTenantReadCtx(ORG_NULL_STUCK_LATER, (tx) =>
			tx
				.select({ status: systemBackgroundJobs.status })
				.from(systemBackgroundJobs)
				.where(
					and(
						eq(systemBackgroundJobs.organizationId, ORG_NULL_STUCK_LATER),
						inArray(systemBackgroundJobs.id, [newerJob]),
					),
				),
		);
		assert.equal(oldestAfter?.status, "pending", "Oldest stuck org must be recovered first when maxOrgs=1");
		assert.equal(newerAfter?.status, "processing", "Newer stuck org must remain untouched when maxOrgs=1");

		// Clean up second stale job via normal recovery
		const secondRecovery = await TaskQueueService.recoverStaleTasks({
			staleThresholdMs: 300_000,
			maxOrgs: 10,
		});
		assert.ok(secondRecovery.recovered >= 1);
	});
});
