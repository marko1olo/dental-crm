import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import {
	communicationEvents,
	communicationOutbox,
	communicationTasks,
	crmLeads,
	messengerInboundEvents,
	organizations,
	patients,
} from "../db/schema.js";
import {
	CommunicationsDispatcher,
	dispatchDueMessages,
	listOutboxOrganizations,
} from "../services/communications/dispatch/dispatcherCore.js";
import {
	claimBatch,
	countQueueRemainder,
	markDeferred,
	markSuppressed,
	releaseStuckLocks,
} from "../services/communications/dispatch/outboxRetryQueue.js";
import { processInboundEvents } from "../services/messengerIngestion.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const NS = "p1SweepersRace";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_FUTURE = fixtureUuid(NS, 3);
const PATIENT_A = fixtureUuid(NS, 10);
const TASK_A = fixtureUuid(NS, 20);
const OUTBOX_A_DUE = fixtureUuid(NS, 30);
const OUTBOX_B_DUE = fixtureUuid(NS, 31);
const OUTBOX_FUTURE = fixtureUuid(NS, 32);
const OUTBOX_STUCK = fixtureUuid(NS, 33);
const OUTBOX_SUPPRESS_TEST = fixtureUuid(NS, 34);
const OUTBOX_DEFER_TEST = fixtureUuid(NS, 35);
const INBOUND_RACE_PATIENT = fixtureUuid(NS, 40);
const INBOUND_RACE_LEAD = fixtureUuid(NS, 41);
const INBOUND_GLOBAL = fixtureUuid(NS, 42);

// Anchor timestamps far in the past so global queries against the shared test DB
// only select rows created by this suite (never unrelated 2025/2026 fixtures).
const TEST_NOW = new Date("2015-06-15T12:00:00.000Z");
const DUE_EARLIER = new Date("2015-06-15T10:00:00.000Z");
const DUE_LATER = new Date("2015-06-15T11:00:00.000Z");
const FUTURE_TIME = new Date("2099-06-16T12:00:00.000Z");
const STUCK_LOCKED_AT = new Date("2015-06-15T11:00:00.000Z");

describe("P1 sweepers, RLS fail-closed guards and inbound SKIP LOCKED race", () => {
	let databaseReady = true;

	before(async () => {
		try {
			await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_FUTURE]);
			for (const [orgId, name] of [
				[ORG_A, "P1 Sweeper Org A"],
				[ORG_B, "P1 Sweeper Org B"],
				[ORG_FUTURE, "P1 Sweeper Org Future"],
			] as const) {
				await withFixtureTenant(orgId, async (tx) => {
					await tx.insert(organizations).values({ id: orgId, name }).onConflictDoNothing();
				});
			}

			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(patients).values({
					id: PATIENT_A,
					organizationId: ORG_A,
					fullName: "Тестов Гонка Иванович",
					phone: "+7 916 777-88-11",
				});
				await tx.insert(communicationTasks).values({
					id: TASK_A,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					assignedRole: "receptionist",
					channel: "sms",
					intent: "general",
					status: "queued",
					dueAt: DUE_EARLIER,
					title: "Задача проверки markSuppressed",
					body: "Тест",
				});
			});
		} catch (error) {
			if (!isDatabaseUnavailable(error)) throw error;
			databaseReady = false;
		}
	});

	after(async () => {
		if (databaseReady) {
			await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_FUTURE]);
		}
	});

	test("parallel processInboundEvents on the same event processes it exactly once (SKIP LOCKED)", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 must be available");

		const racePhone = "79167778811";
		const unknownPhone = "79997770099";

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(messengerInboundEvents).values([
				{
					id: INBOUND_RACE_PATIENT,
					organizationId: ORG_A,
					channel: "whatsapp",
					externalChatId: racePhone,
					messageText: "Параллельное сообщение пациента",
					eventKind: "message",
				},
				{
					id: INBOUND_RACE_LEAD,
					organizationId: ORG_A,
					channel: "whatsapp",
					externalChatId: unknownPhone,
					messageText: "Параллельное обращение нового лида",
					eventKind: "message",
				},
			]);
		});

		const reports = await Promise.all([
			processInboundEvents({ limit: 20, organizationId: ORG_A }),
			processInboundEvents({ limit: 20, organizationId: ORG_A }),
			processInboundEvents({ limit: 20, organizationId: ORG_A }),
		]);

		const totalProcessed = reports.reduce((sum, r) => sum + r.processed, 0);
		assert.equal(totalProcessed, 2, JSON.stringify(reports));

		const totalFailed = reports.reduce((sum, r) => sum + r.failed, 0);
		assert.equal(totalFailed, 0, JSON.stringify(reports));

		const [commRows, leadRows] = await withFixtureTenant(ORG_A, async (tx) => {
			const c = await tx
				.select({ id: communicationEvents.id, message: communicationEvents.message })
				.from(communicationEvents)
				.where(
					and(
						eq(communicationEvents.organizationId, ORG_A),
						eq(communicationEvents.patientId, PATIENT_A),
					),
				);
			const l = await tx
				.select({ id: crmLeads.id, phone: crmLeads.phone })
				.from(crmLeads)
				.where(
					and(
						eq(crmLeads.organizationId, ORG_A),
						eq(crmLeads.phone, unknownPhone),
					),
				);
			return [c, l] as const;
		});

		assert.equal(commRows.length, 1, `Expected 1 communication event, got ${commRows.length}`);
		assert.equal(leadRows.length, 1, `Expected 1 lead, got ${leadRows.length}`);
	});

	test("global processInboundEvents discovers and processes pending events via single cross-tenant query", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 must be available");

		const globalCreatedAt = new Date("2015-01-01T00:00:00.000Z");
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(messengerInboundEvents).values({
				id: INBOUND_GLOBAL,
				organizationId: ORG_A,
				channel: "sms",
				externalChatId: "79167778811",
				messageText: "Глобальный воркер проверка",
				eventKind: "message",
				createdAt: globalCreatedAt,
			});
		});

		const report = await processInboundEvents({ limit: 50 });
		assert.ok(report.processed >= 1, JSON.stringify(report));

		const [eventRow] = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({ processedAt: messengerInboundEvents.processedAt })
				.from(messengerInboundEvents)
				.where(
					and(
						eq(messengerInboundEvents.organizationId, ORG_A),
						eq(messengerInboundEvents.id, INBOUND_GLOBAL),
					),
				),
		);
		assert.ok(eventRow?.processedAt instanceof Date, "Global sweeper must process earliest pending event");
	});

	test("listOutboxOrganizations excludes future next_attempt_at and orders due orgs by urgency", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 must be available");

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(communicationOutbox).values({
				id: OUTBOX_A_DUE,
				organizationId: ORG_A,
				channel: "telegram",
				intent: "general",
				scope: "service",
				recipientAddress: "1001",
				body: "Напоминание A (раньше)",
				status: "queued",
				scheduledAt: DUE_EARLIER,
				nextAttemptAt: DUE_EARLIER,
				dedupeKey: "p1:a:due",
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(communicationOutbox).values({
				id: OUTBOX_B_DUE,
				organizationId: ORG_B,
				channel: "telegram",
				intent: "general",
				scope: "service",
				recipientAddress: "1002",
				body: "Напоминание B (позже)",
				status: "queued",
				scheduledAt: DUE_LATER,
				nextAttemptAt: DUE_LATER,
				dedupeKey: "p1:b:due",
			});
		});

		await withFixtureTenant(ORG_FUTURE, async (tx) => {
			await tx.insert(communicationOutbox).values({
				id: OUTBOX_FUTURE,
				organizationId: ORG_FUTURE,
				channel: "telegram",
				intent: "general",
				scope: "service",
				recipientAddress: "1003",
				body: "Будущее напоминание",
				status: "queued",
				scheduledAt: FUTURE_TIME,
				nextAttemptAt: FUTURE_TIME,
				dedupeKey: "p1:future",
			});
		});

		const orgs = await listOutboxOrganizations(TEST_NOW, 10);
		assert.equal(orgs.includes(ORG_FUTURE), false, "Future-only org must be excluded");
		const idxA = orgs.indexOf(ORG_A);
		const idxB = orgs.indexOf(ORG_B);
		assert.ok(idxA >= 0, `ORG_A missing from ${JSON.stringify(orgs)}`);
		assert.ok(idxB >= 0, `ORG_B missing from ${JSON.stringify(orgs)}`);
		assert.ok(idxA < idxB, "ORG_A (earlier next_attempt_at) must come before ORG_B");
	});

	test("getStatus(orgId) does not claim due rows and reports queue remainder", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 must be available");

		const dispatcher = new CommunicationsDispatcher();
		const statusFuture = await dispatcher.getStatus(ORG_FUTURE);
		assert.equal(statusFuture.claimed, 0, "getStatus must not claim messages");
		assert.equal(statusFuture.awaitingSchedule, 1, "getStatus must preserve countQueueRemainder");

		// Calling getStatus on an org WITH a due row must still claim 0 rows and leave it queued.
		const statusDue = await dispatcher.getStatus(ORG_A);
		assert.equal(statusDue.claimed, 0, "getStatus must not claim due rows");

		const [futureRow, dueRow] = await Promise.all([
			withFixtureTenant(ORG_FUTURE, (tx) =>
				tx
					.select({ status: communicationOutbox.status })
					.from(communicationOutbox)
					.where(
						and(
							eq(communicationOutbox.organizationId, ORG_FUTURE),
							eq(communicationOutbox.id, OUTBOX_FUTURE),
						),
					),
			),
			withFixtureTenant(ORG_A, (tx) =>
				tx
					.select({ status: communicationOutbox.status })
					.from(communicationOutbox)
					.where(
						and(
							eq(communicationOutbox.organizationId, ORG_A),
							eq(communicationOutbox.id, OUTBOX_A_DUE),
						),
					),
			),
		]);
		assert.equal(futureRow[0]?.status, "queued");
		assert.equal(dueRow[0]?.status, "queued");
	});

	test("global dispatchDueMessages breaks when budget <= 0 without touching later orgs", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 must be available");

		const report = await dispatchDueMessages({
			now: TEST_NOW,
			batchSize: 1,
			workerId: "test-budget-break",
			stuckLockMinutes: 10,
		});
		assert.equal(report.claimed, 1, JSON.stringify(report));

		const [rowB] = await withFixtureTenant(ORG_B, (tx) =>
			tx
				.select({ status: communicationOutbox.status, lockedBy: communicationOutbox.lockedBy })
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_B),
						eq(communicationOutbox.id, OUTBOX_B_DUE),
					),
				),
		);
		assert.equal(rowB?.status, "queued", "ORG_B row must remain queued when budget exhausted on ORG_A");
		assert.equal(rowB?.lockedBy, null);
	});

	test("releaseStuckLocks, claimBatch and countQueueRemainder work with organizationId = null pre-filter", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 must be available");

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(communicationOutbox).values({
				id: OUTBOX_STUCK,
				organizationId: ORG_A,
				channel: "telegram",
				intent: "general",
				scope: "service",
				recipientAddress: "1004",
				body: "Зависшая отправка",
				status: "sending",
				lockedAt: STUCK_LOCKED_AT,
				lockedBy: "dead-worker",
				scheduledAt: DUE_EARLIER,
				nextAttemptAt: DUE_EARLIER,
				dedupeKey: "p1:a:stuck",
			});
		});

		const released = await releaseStuckLocks(TEST_NOW, 10, null);
		assert.ok(released >= 1, `Expected at least 1 stuck lock released, got ${released}`);

		const claimed = await claimBatch(TEST_NOW, 1, "test-global-claim", null);
		assert.equal(claimed.length, 1, "Global claimBatch must stop at batchSize");

		const remainder = await countQueueRemainder(TEST_NOW, null, []);
		assert.ok(remainder.awaitingSchedule >= 1, JSON.stringify(remainder));
	});

	test("markSuppressed and markDeferred fail closed on empty organizationId and isolate cross-tenant updates", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 must be available");

		const [rowSuppress, rowDefer] = await withFixtureTenant(ORG_A, async (tx) => {
			const inserted = await tx
				.insert(communicationOutbox)
				.values([
					{
						id: OUTBOX_SUPPRESS_TEST,
						organizationId: ORG_A,
						taskId: TASK_A,
						channel: "sms",
						intent: "general",
						scope: "service",
						recipientAddress: "+79167778811",
						body: "Тест suppress",
						status: "sending",
						scheduledAt: DUE_EARLIER,
						nextAttemptAt: DUE_EARLIER,
						dedupeKey: "p1:suppress:test",
					},
					{
						id: OUTBOX_DEFER_TEST,
						organizationId: ORG_A,
						channel: "sms",
						intent: "general",
						scope: "service",
						recipientAddress: "+79167778811",
						body: "Тест defer",
						status: "sending",
						scheduledAt: DUE_EARLIER,
						nextAttemptAt: DUE_EARLIER,
						dedupeKey: "p1:defer:test",
					},
				])
				.returning();
			const s = inserted.find((r) => r.id === OUTBOX_SUPPRESS_TEST);
			const d = inserted.find((r) => r.id === OUTBOX_DEFER_TEST);
			assert.ok(s && d);
			return [s, d] as const;
		});

		await assert.rejects(
			() => markSuppressed({ ...rowSuppress, organizationId: "" }, "missing org", TEST_NOW),
			/organizationId is required/,
		);
		await assert.rejects(
			() => markSuppressed({ ...rowSuppress, organizationId: "   " }, "blank org", TEST_NOW),
			/organizationId is required/,
		);
		await assert.rejects(
			() => markDeferred({ ...rowDefer, organizationId: "" }, FUTURE_TIME, "missing org", TEST_NOW),
			/organizationId is required/,
		);
		await assert.rejects(
			() => markDeferred({ ...rowDefer, organizationId: "   " }, FUTURE_TIME, "blank org", TEST_NOW),
			/organizationId is required/,
		);

		// Cross-tenant attempt (wrong organizationId ORG_B against ORG_A's row ID) must touch 0 rows.
		await markSuppressed({ ...rowSuppress, organizationId: ORG_B }, "cross-tenant attack", TEST_NOW);
		await markDeferred({ ...rowDefer, organizationId: ORG_B }, FUTURE_TIME, "cross-tenant attack", TEST_NOW);

		const [afterCrossSuppress, afterCrossDefer, taskAfterCross] = await withFixtureTenant(
			ORG_A,
			async (tx) => {
				const [s] = await tx
					.select({ status: communicationOutbox.status, lastErrorMessage: communicationOutbox.lastErrorMessage })
					.from(communicationOutbox)
					.where(
						and(
							eq(communicationOutbox.organizationId, ORG_A),
							eq(communicationOutbox.id, OUTBOX_SUPPRESS_TEST),
						),
					);
				const [d] = await tx
					.select({ status: communicationOutbox.status, lastErrorMessage: communicationOutbox.lastErrorMessage })
					.from(communicationOutbox)
					.where(
						and(
							eq(communicationOutbox.organizationId, ORG_A),
							eq(communicationOutbox.id, OUTBOX_DEFER_TEST),
						),
					);
				const [t] = await tx
					.select({ status: communicationTasks.status })
					.from(communicationTasks)
					.where(
						and(
							eq(communicationTasks.organizationId, ORG_A),
							eq(communicationTasks.id, TASK_A),
						),
					);
				return [s, d, t] as const;
			},
		);

		assert.equal(afterCrossSuppress?.status, "sending", "Cross-tenant markSuppressed must not modify ORG_A row");
		assert.equal(afterCrossDefer?.status, "sending", "Cross-tenant markDeferred must not modify ORG_A row");
		assert.equal(taskAfterCross?.status, "queued", "Cross-tenant markSuppressed must not modify ORG_A task");

		// Legitimate tenant call updates row and linked task cleanly.
		await markSuppressed(rowSuppress, "valid suppress", TEST_NOW);
		await markDeferred(rowDefer, FUTURE_TIME, "valid defer", TEST_NOW);

		const [afterValidSuppress, afterValidDefer, taskAfterValid] = await withFixtureTenant(
			ORG_A,
			async (tx) => {
				const [s] = await tx
					.select({ status: communicationOutbox.status, lastErrorMessage: communicationOutbox.lastErrorMessage })
					.from(communicationOutbox)
					.where(
						and(
							eq(communicationOutbox.organizationId, ORG_A),
							eq(communicationOutbox.id, OUTBOX_SUPPRESS_TEST),
						),
					);
				const [d] = await tx
					.select({ status: communicationOutbox.status, nextAttemptAt: communicationOutbox.nextAttemptAt })
					.from(communicationOutbox)
					.where(
						and(
							eq(communicationOutbox.organizationId, ORG_A),
							eq(communicationOutbox.id, OUTBOX_DEFER_TEST),
						),
					);
				const [t] = await tx
					.select({ status: communicationTasks.status, lastErrorMessage: communicationTasks.lastErrorMessage })
					.from(communicationTasks)
					.where(
						and(
							eq(communicationTasks.organizationId, ORG_A),
							eq(communicationTasks.id, TASK_A),
						),
					);
				return [s, d, t] as const;
			},
		);

		assert.equal(afterValidSuppress?.status, "suppressed");
		assert.equal(afterValidSuppress?.lastErrorMessage, "valid suppress");
		assert.equal(taskAfterValid?.status, "failed");
		assert.equal(taskAfterValid?.lastErrorMessage, "valid suppress");
		assert.equal(afterValidDefer?.status, "queued");
		assert.equal(afterValidDefer?.nextAttemptAt.getTime(), FUTURE_TIME.getTime());
	});
});
