import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { withTenantReadCtx } from "../../../../db/rls.js";
import { organizations, systemRamWatchdogs } from "../../../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../../../tests/support/fixtureOrganizations.js";
import {
	DISK_CRITICAL_AVAILABLE_BYTES,
	DISK_WARNING_AVAILABLE_BYTES,
	ServerHealthWatchdog,
	type WatchdogPoolLike,
} from "../../ServerHealthWatchdog.js";
import {
	aggregateQueueMetrics,
	bucketQueueStatus,
	composeOverallHealthSummary,
	evaluateDiskStatSample,
} from "../watchdogMetrics.pure.js";
import { formatPrometheusExposition } from "../watchdogPrometheus.pure.js";

const FIXTURE = "watchdogModules6G";
const ORG_ID = fixtureUuid(FIXTURE, 1);

describe("watchdogModules 6G: pure evaluations, AbortSignal timeouts & PG18 under STRICT_TENANT_DB_TRAP", () => {
	before(async () => {
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Watchdog 6G Clinic",
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("pure disk, queue bucketing, overall status composition & OpenMetrics label escaping", () => {
		const warnDisk = evaluateDiskStatSample("/var/lib/dente", {
			bsize: 4096,
			blocks: 1_000_000,
			bfree: 300_000,
			bavail: Math.floor((DISK_WARNING_AVAILABLE_BYTES - 1024 * 1024) / 4096),
		});
		assert.equal(warnDisk.status, "warning");

		const critDisk = evaluateDiskStatSample("/var/lib/dente", {
			bsize: 4096,
			blocks: 1_000_000,
			bfree: 100_000,
			bavail: Math.floor((DISK_CRITICAL_AVAILABLE_BYTES - 1024 * 1024) / 4096),
		});
		assert.equal(critDisk.status, "critical");

		assert.equal(bucketQueueStatus("dead_letter"), "deadLetter");
		assert.equal(bucketQueueStatus("in_flight"), "processing");
		assert.equal(bucketQueueStatus("rejected_by_remd"), "failed");
		assert.equal(bucketQueueStatus("delivered_to_epgu"), "completed");
		assert.equal(bucketQueueStatus("suppressed"), "cancelled");
		assert.equal(bucketQueueStatus("unknown_future_status"), "pending");

		const qMetrics = aggregateQueueMetrics([
			{
				queueName: 'special"queue\\line\n1',
				subsystem: "ai_jobs",
				status: "dead_letter",
				count: 10,
			},
		]);
		assert.equal(qMetrics.status, "critical");
		assert.equal(qMetrics.deadLetter, 10);

		const mem = ServerHealthWatchdog.collectMemoryMetrics({
			customMemoryUsage: {
				rss: 200_000_000,
				heapTotal: 150_000_000,
				heapUsed: 100_000_000,
				external: 10_000_000,
				arrayBuffers: 2_000_000,
			},
			customHeapLimit: 1_000_000_000,
		});
		const summary = composeOverallHealthSummary({
			memory: mem,
			database: {
				totalCount: 5,
				idleCount: 4,
				activeCount: 1,
				waitingCount: 0,
				maxConnections: 10,
				utilizationRatio: 0.1,
				status: "healthy",
				isResponsive: true,
				responseTimeMs: 1,
				lastError: null,
			},
			queues: qMetrics,
			disk: critDisk,
		});
		assert.equal(summary.status, "critical");
		assert.ok(summary.statusReason.includes("dead_letter=10"));

		const prom = formatPrometheusExposition({
			timestamp: "2026-12-15T09:00:00.000Z",
			uptimeSeconds: 42,
			status: summary.status,
			statusReason: summary.statusReason,
			environment: "test",
			nodeVersion: process.version,
			pid: process.pid,
			memory: mem,
			database: {
				totalCount: 5,
				idleCount: 4,
				activeCount: 1,
				waitingCount: 0,
				maxConnections: 10,
				utilizationRatio: 0.1,
				status: "healthy",
				isResponsive: true,
				responseTimeMs: 1,
				lastError: null,
			},
			queues: qMetrics,
			disk: critDisk,
		});
		assert.ok(prom.includes('queue="special\\"queue\\\\line\\n1"'));
		assert.ok(prom.includes("dente_disk_status 2"));
	});

	test("probes respect AbortSignal and timeout cleanly without hanging", async () => {
		const controller = new AbortController();
		controller.abort();

		let keepAliveTimer: ReturnType<typeof setTimeout> | undefined;
		keepAliveTimer = setTimeout(() => {}, 5000);
		try {
			const neverSettlingPool: WatchdogPoolLike = {
				totalCount: 1,
				idleCount: 0,
				waitingCount: 0,
				options: { max: 10 },
				query: () => new Promise(() => {}),
			};

			const abortedDb = await ServerHealthWatchdog.collectDatabaseMetrics({
				customPool: neverSettlingPool,
				checkDbPing: true,
				dbPingTimeoutMs: 5000,
				signal: controller.signal,
			});
			assert.equal(abortedDb.isResponsive, false);
			assert.equal(abortedDb.status, "critical");
			assert.ok(abortedDb.lastError?.includes("aborted"));

			const timedOutDb = await ServerHealthWatchdog.collectDatabaseMetrics({
				customPool: neverSettlingPool,
				checkDbPing: true,
				dbPingTimeoutMs: 25,
			});
			assert.equal(timedOutDb.isResponsive, false);
			assert.equal(timedOutDb.status, "critical");
			assert.ok(timedOutDb.lastError?.includes("timeout after 25ms"));

			const abortedDisk = await ServerHealthWatchdog.collectDiskMetrics({
				customStatfs: () => new Promise(() => {}),
				signal: controller.signal,
			});
			assert.equal(abortedDisk.status, "warning");
			assert.ok(abortedDisk.lastError?.includes("aborted"));

			const neverSettlingQueueDb = {
				execute: () => new Promise(() => {}),
			};
			const timedOutQueues = await ServerHealthWatchdog.collectQueueMetrics({
				customDb: neverSettlingQueueDb,
				timeoutMs: 25,
			});
			assert.equal(timedOutQueues.status, "warning");
			assert.ok(timedOutQueues.lastError?.includes("timeout after 25ms"));

			const abortedQueues = await ServerHealthWatchdog.collectQueueMetrics({
				customDb: neverSettlingQueueDb,
				timeoutMs: 5000,
				signal: controller.signal,
			});
			assert.equal(abortedQueues.status, "warning");
			assert.ok(abortedQueues.lastError?.includes("aborted"));

			const deadDbSnapshot = await ServerHealthWatchdog.getSystemMetrics({
				customPool: neverSettlingPool,
				checkDbPing: true,
				dbPingTimeoutMs: 25,
				customStatfs: async () => ({
					bsize: 4096,
					blocks: 1_000_000,
					bfree: 900_000,
					bavail: 900_000,
				}),
			});
			assert.equal(deadDbSnapshot.database.isResponsive, false);
			assert.equal(deadDbSnapshot.queues.status, "warning");
			assert.ok(deadDbSnapshot.queues.lastError?.includes("PostgreSQL не отвечает"));
		} finally {
			if (keepAliveTimer !== undefined) {
				clearTimeout(keepAliveTimer);
			}
		}
	});

	test("PG18 readiness, 8-queue snapshot, getSystemMetrics & recordRamSnapshot work under STRICT_TENANT_DB_TRAP", async () => {
		const readiness = await ServerHealthWatchdog.collectReadinessSnapshot();
		assert.equal(readiness.dbReady, true);
		assert.equal(readiness.rlsGuardActive, true);

		const metrics = await ServerHealthWatchdog.getSystemMetrics({ checkDbPing: true });
		assert.equal(metrics.database.isResponsive, true);
		assert.ok(metrics.queues.monitoredQueues?.includes("fiscal_receipt_queue"));
		assert.ok(metrics.disk && metrics.disk.totalBytes > 0);

		await ServerHealthWatchdog.recordRamSnapshot(ORG_ID);
		const rows = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select()
				.from(systemRamWatchdogs)
				.where(eq(systemRamWatchdogs.organizationId, ORG_ID)),
		);
		assert.equal(rows.length, 1);
		assert.ok(Number(rows[0]?.heapUsedMb) > 0);
	});
});
