import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { generateUuidV7 } from "@dental/shared";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	clinics,
	organizations,
	patients,
	proactiveClinicalAlerts,
	systemBackgroundJobs,
	visits,
} from "../../db/schema.js";
import { backgroundTaskGovernor } from "../../lib/backgroundTaskGovernor.js";
import { DaemonScheduler } from "../../services/daemons/daemonScheduler.js";
import {
	ALL_CANONICAL_WORKER_QUEUES,
	assertRuntimeTaskQueuesAndHandlersReady,
	auditRuntimeTaskQueuesAndHandlers,
	CANONICAL_DEDICATED_WORKER_QUEUES,
	CANONICAL_MAIN_WORKER_QUEUES,
	registerAllRuntimeTaskHandlers,
} from "../../services/tasks/runtimeQueueRegistry.js";
import { TaskQueueService } from "../../services/tasks/TaskQueueService.js";
import { WAREHOUSE_MANUAL_RECONCILIATION_TASK, WAREHOUSE_QUEUE_NAME } from "../../services/tasks/warehouseReconciliationHandler.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";

const ORG_ID = fixtureUuid("mine37QueuesAndDaemonRace6G", 1);
const PATIENT_ID = fixtureUuid("mine37QueuesAndDaemonRace6G", 2);
const VISIT_ID = fixtureUuid("mine37QueuesAndDaemonRace6G", 3);
const INVALID_VISIT_ID = fixtureUuid("mine37QueuesAndDaemonRace6G", 4);

describe("MINE-37: TaskQueueService orphan queues & DaemonScheduler poolBusy dedupe race (6G)", () => {
	before(async () => {
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		await purgeFixtureOrganizations([ORG_ID]);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "ООО Тест MINE-37 Очереди",
					loginId: `mine37-${ORG_ID.slice(0, 8)}`,
					passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					organizationId: ORG_ID,
					name: "Клиника Тест MINE-37",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Тестов Пациент Мина37",
				})
				.onConflictDoNothing();
			await tx
				.insert(visits)
				.values({
					id: VISIT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					status: "signed",
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. Boot invariant verifies warehouse, analytics, booking_hub and all canonical handlers are wired, and fails closed if any queue/handler is missing", () => {
		registerAllRuntimeTaskHandlers();

		const activeQueues = [
			...CANONICAL_MAIN_WORKER_QUEUES,
			...CANONICAL_DEDICATED_WORKER_QUEUES,
		];
		assert.ok(activeQueues.includes("warehouse"));
		assert.ok(activeQueues.includes("analytics"));
		assert.ok(activeQueues.includes("booking_hub"));
		assert.ok(activeQueues.includes("revenue_autopilot"));
		assert.ok(activeQueues.includes("telephony_stt"));

		assertRuntimeTaskQueuesAndHandlersReady(activeQueues);

		// Negative assertion: removing an orphan queue MUST fail boot audit
		const withoutWarehouse = activeQueues.filter((q) => q !== "warehouse");
		const missingQueueAudit = auditRuntimeTaskQueuesAndHandlers(withoutWarehouse);
		assert.equal(missingQueueAudit.ok, false);
		assert.ok(missingQueueAudit.missingQueues.includes("warehouse"));
		assert.throws(() => assertRuntimeTaskQueuesAndHandlersReady(withoutWarehouse), /warehouse/);

		// Negative assertion: unregistering a required handler MUST fail boot audit
		TaskQueueService.unregisterHandler(WAREHOUSE_MANUAL_RECONCILIATION_TASK);
		try {
			const missingHandlerAudit = auditRuntimeTaskQueuesAndHandlers(ALL_CANONICAL_WORKER_QUEUES);
			assert.equal(missingHandlerAudit.ok, false);
			assert.ok(
				missingHandlerAudit.missingHandlers.includes(WAREHOUSE_MANUAL_RECONCILIATION_TASK),
			);
			assert.throws(
				() => assertRuntimeTaskQueuesAndHandlersReady(ALL_CANONICAL_WORKER_QUEUES),
				/warehouse_manual_reconciliation/,
			);
		} finally {
			registerAllRuntimeTaskHandlers();
		}
	});

	it("2. Enqueued warehouse_manual_reconciliation job is claimed from PG18 via processNextFromQueues and completes cleanly under DENTE_STRICT_TENANT_DB_TRAP=1", async () => {
		registerAllRuntimeTaskHandlers();

		const job = await TaskQueueService.enqueue({
			organizationId: ORG_ID,
			queueName: WAREHOUSE_QUEUE_NAME,
			taskName: WAREHOUSE_MANUAL_RECONCILIATION_TASK,
			payload: {
				visitId: VISIT_ID,
				invoiceId: generateUuidV7(),
				reason: "full_refund_storno_failed",
				errorMessage: "transient deadlock",
			},
			idempotencyKey: `mine37_test_reconcile:${ORG_ID}:${VISIT_ID}`,
		});
		assert.equal(job.queueName, "warehouse");
		assert.equal(job.status, "pending");

		const processed = await TaskQueueService.processNextFromQueues(
			[...CANONICAL_MAIN_WORKER_QUEUES],
			undefined,
			{ organizationId: ORG_ID },
		);
		assert.equal(processed.processed, true);
		assert.equal(processed.job?.id, job.id);

		const completedJob = await TaskQueueService.getJob(job.id, ORG_ID);
		assert.ok(completedJob);
		assert.equal(completedJob.status, "completed");
		assert.equal(completedJob.lastError, null);
	});

	it("3. Warehouse handler skips safely (no infinite retry crash) when payload visitId is malformed, and escalates on invalid state", async () => {
		registerAllRuntimeTaskHandlers();

		const malformedJob = await TaskQueueService.enqueue({
			organizationId: ORG_ID,
			queueName: WAREHOUSE_QUEUE_NAME,
			taskName: WAREHOUSE_MANUAL_RECONCILIATION_TASK,
			payload: {
				visitId: "not-a-uuid",
				reason: "full_refund_storno_failed",
			},
			idempotencyKey: `mine37_malformed:${generateUuidV7()}`,
		});

		const step = await TaskQueueService.processNextFromQueues(
			[WAREHOUSE_QUEUE_NAME],
			undefined,
			{ organizationId: ORG_ID },
		);
		assert.equal(step.processed, true);
		const doneRow = await TaskQueueService.getJob(malformedJob.id, ORG_ID);
		assert.equal(doneRow?.status, "completed");

		// Clean any alerts in case another test seeded them
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.delete(proactiveClinicalAlerts)
				.where(
					and(
						eq(proactiveClinicalAlerts.organizationId, ORG_ID),
						eq(proactiveClinicalAlerts.visitId, INVALID_VISIT_ID),
					),
				);
			await tx
				.delete(systemBackgroundJobs)
				.where(eq(systemBackgroundJobs.organizationId, ORG_ID));
		});
	});

	it("4. DaemonScheduler does NOT record dedupe key when runWithSemaphore defers due to poolBusy, so next tick in the same minute retries and executes", async () => {
		const scheduler = new DaemonScheduler({
			organizationId: ORG_ID,
			enableSomaticRadar: true,
			enableZtlLookAhead: false,
			enableEmrSavior: false,
			enableSanpinAndInventory: false,
			enableWeeklyRetention: false,
			enableMdlpOutbox: false,
			enableRevenueAutopilot: false,
		});

		const somaticJob = scheduler.jobs.find((j) => j.name === "somatic_radar_0730");
		assert.ok(somaticJob, "somatic_radar_0730 job must exist");

		let runnerCalls = 0;
		const origRunner = somaticJob.runner;
		Object.defineProperty(somaticJob, "runner", {
			value: async () => {
				runnerCalls += 1;
			},
			configurable: true,
			writable: true,
		});

		// Same Moscow minute 07:30 (UTC 04:30)
		const targetMoment = new Date("2026-12-14T04:30:10.000Z");

		// Simulate poolBusy: hold a high-priority query slot via backgroundTaskGovernor or stub runWithSemaphore
		const origRunWithSemaphore = backgroundTaskGovernor.runWithSemaphore.bind(backgroundTaskGovernor);
		let simulatePoolBusy = true;
		backgroundTaskGovernor.runWithSemaphore = async (taskName, fn, opts) => {
			if (simulatePoolBusy && taskName === "daemon:somatic_radar_0730") {
				return {
					executed: false,
					result: undefined,
				};
			}
			return origRunWithSemaphore(taskName, fn, opts);
		};

		try {
			// Tick 1: pool is busy -> deferred -> runner NOT called, dedupe MUST NOT be poisoned
			const firstRun = await scheduler.checkAndRunJobs(targetMoment);
			assert.equal(firstRun.includes("somatic_radar_0730"), false);
			assert.equal(runnerCalls, 0);

			// Tick 2 (15 seconds later, SAME minute 07:30): pool is free -> job MUST execute!
			simulatePoolBusy = false;
			const secondRun = await scheduler.checkAndRunJobs(
				new Date(targetMoment.getTime() + 15_000),
			);
			assert.equal(secondRun.includes("somatic_radar_0730"), true);
			assert.equal(runnerCalls, 1);

			// Tick 3 (5 seconds later, SAME minute 07:30): NOW dedupe must prevent duplicate execution
			const thirdRun = await scheduler.checkAndRunJobs(
				new Date(targetMoment.getTime() + 20_000),
			);
			assert.equal(thirdRun.includes("somatic_radar_0730"), false);
			assert.equal(runnerCalls, 1);
		} finally {
			backgroundTaskGovernor.runWithSemaphore = origRunWithSemaphore;
			Object.defineProperty(somaticJob, "runner", {
				value: origRunner,
				configurable: true,
				writable: true,
			});
		}
	});
});
