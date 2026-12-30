import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
	clinics,
	communicationOutbox,
	communicationTasks,
	organizations,
	patients,
} from "../../db/schema.js";
import { withCrossTenantInfra } from "../../security/publicTokenResolver.js";
import { dispatchDueCareTasks } from "../../services/communications/dispatchWorker.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const FIXTURE = "batch292DispatchFairness";
const RAW_PAIR_A = [fixtureUuid(FIXTURE, 0x01), fixtureUuid(FIXTURE, 0x02)].sort();
const ORG_NEWER_SMALL_UUID = RAW_PAIR_A[0] as string;
const ORG_OLDER_LARGE_UUID = RAW_PAIR_A[1] as string;
const ORG_FUTURE = fixtureUuid(FIXTURE, 0x03);
const RAW_TIE_PAIR = [fixtureUuid(FIXTURE, 0x04), fixtureUuid(FIXTURE, 0x05)].sort();
const ORG_TIE_LOW = RAW_TIE_PAIR[0] as string;
const ORG_TIE_HIGH = RAW_TIE_PAIR[1] as string;

const ALL_ORGS = [
	ORG_NEWER_SMALL_UUID,
	ORG_OLDER_LARGE_UUID,
	ORG_FUTURE,
	ORG_TIE_LOW,
	ORG_TIE_HIGH,
] as const;

const CLINIC_NEWER = fixtureUuid(FIXTURE, 0x11);
const CLINIC_OLDER = fixtureUuid(FIXTURE, 0x12);
const CLINIC_FUTURE = fixtureUuid(FIXTURE, 0x13);
const CLINIC_TIE_LOW = fixtureUuid(FIXTURE, 0x14);
const CLINIC_TIE_HIGH = fixtureUuid(FIXTURE, 0x15);

const PATIENT_NEWER = fixtureUuid(FIXTURE, 0x21);
const PATIENT_OLDER = fixtureUuid(FIXTURE, 0x22);
const PATIENT_FUTURE = fixtureUuid(FIXTURE, 0x23);
const PATIENT_TIE_LOW = fixtureUuid(FIXTURE, 0x24);
const PATIENT_TIE_HIGH = fixtureUuid(FIXTURE, 0x25);

const TASK_NEWER = fixtureUuid(FIXTURE, 0x31);
const TASK_OLDER = fixtureUuid(FIXTURE, 0x32);
const TASK_FUTURE = fixtureUuid(FIXTURE, 0x33);
const TASK_TIE_LOW = fixtureUuid(FIXTURE, 0x34);
const TASK_TIE_HIGH = fixtureUuid(FIXTURE, 0x35);

const ENV_KEYS = [
	"DENTE_AUTOPILOT_GLOBAL_KILL",
	"DENTE_DEMO_MODE",
	"DENTE_DEMO_SHOWCASE",
] as const;

async function seedOrgWithTask(params: {
	readonly orgId: string;
	readonly clinicId: string;
	readonly patientId: string;
	readonly taskId: string;
	readonly label: string;
	readonly phone: string;
	readonly dueAt: Date;
}): Promise<void> {
	await withFixtureTenant(params.orgId, async (tx) => {
		await tx
			.insert(organizations)
			.values({ id: params.orgId, name: params.label })
			.onConflictDoUpdate({
				target: organizations.id,
				set: { name: params.label },
			});
		await tx
			.insert(clinics)
			.values({
				id: params.clinicId,
				organizationId: params.orgId,
				name: `${params.label} (филиал)`,
				timezone: "Europe/Moscow",
			})
			.onConflictDoUpdate({
				target: clinics.id,
				set: { name: `${params.label} (филиал)`, timezone: "Europe/Moscow" },
			});
		await tx
			.insert(patients)
			.values({
				id: params.patientId,
				organizationId: params.orgId,
				fullName: `Пациент ${params.label}`,
				phone: params.phone,
			})
			.onConflictDoUpdate({
				target: patients.id,
				set: { fullName: `Пациент ${params.label}`, phone: params.phone },
			});
		await tx
			.insert(communicationTasks)
			.values({
				id: params.taskId,
				organizationId: params.orgId,
				clinicId: params.clinicId,
				patientId: params.patientId,
				assignedRole: "reception",
				channel: "sms",
				intent: "post_visit_instruction",
				status: "scheduled",
				priority: "normal",
				dueAt: params.dueAt,
				title: "Контрольный звонок",
				body: "Напоминаем о контрольном визите завтра.",
			})
			.onConflictDoUpdate({
				target: communicationTasks.id,
				set: {
					status: "scheduled",
					dueAt: params.dueAt,
					lastErrorMessage: null,
					lastEventAt: null,
				},
			});
	});
}

async function readTaskState(orgId: string, taskId: string) {
	return withFixtureTenant(orgId, async (tx) => {
		const [task] = await tx
			.select({
				status: communicationTasks.status,
				lastErrorMessage: communicationTasks.lastErrorMessage,
			})
			.from(communicationTasks)
			.where(
				and(
					eq(communicationTasks.organizationId, orgId),
					eq(communicationTasks.id, taskId),
				),
			);
		const outboxRows = await tx
			.select({
				id: communicationOutbox.id,
				dedupeKey: communicationOutbox.dedupeKey,
			})
			.from(communicationOutbox)
			.where(
				and(
					eq(communicationOutbox.organizationId, orgId),
					eq(communicationOutbox.taskId, taskId),
				),
			);
		return { task, outboxCount: outboxRows.length, dedupeKey: outboxRows[0]?.dedupeKey ?? null };
	});
}

describe("Batch 292: dispatchDueCareTasks fairness ordering & FORCE RLS (6G)", () => {
	let dbAvailable = true;
	let baseDueMs = Date.now() - 24 * 3600_000;
	const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

	before(async () => {
		for (const key of ENV_KEYS) {
			savedEnv[key] = process.env[key];
		}
		delete process.env.DENTE_AUTOPILOT_GLOBAL_KILL;
		delete process.env.DENTE_DEMO_MODE;
		delete process.env.DENTE_DEMO_SHOWCASE;

		try {
			await purgeFixtureOrganizations([...ALL_ORGS]);
			// Anchor fixture due_at timestamps strictly before any leftover scheduled rows in the shared PG18 DB.
			const earliestRow = await withCrossTenantInfra(async (tx) => {
				const res = await tx
					.select({ minDueAt: sql<Date | string | null>`MIN(${communicationTasks.dueAt})` })
					.from(communicationTasks)
					.where(eq(communicationTasks.status, "scheduled"));
				return res[0]?.minDueAt ?? null;
			});
			const earliestMs = earliestRow ? new Date(earliestRow).getTime() : Date.now();
			baseDueMs = Math.min(earliestMs, Date.now()) - 24 * 3600_000;
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				dbAvailable = false;
			} else {
				throw err;
			}
		}
	});

	after(async () => {
		if (dbAvailable) {
			await purgeFixtureOrganizations([...ALL_ORGS]);
		}
		for (const key of ENV_KEYS) {
			const prev = savedEnv[key];
			if (prev === undefined) delete process.env[key];
			else process.env[key] = prev;
		}
	});

	test("1. oldest MIN(due_at) wins maxOrgs=1 even when the newer org has a smaller UUID, and future tasks stay scheduled", async () => {
		assert.equal(dbAvailable, true, "PG18 is required for Batch 292 fairness tests");
		assert.ok(ORG_NEWER_SMALL_UUID < ORG_OLDER_LARGE_UUID);

		const now = new Date();
		const olderDue = new Date(baseDueMs - 2 * 3600_000);
		const newerDue = new Date(baseDueMs - 1 * 3600_000);
		const futureDue = new Date(now.getTime() + 2 * 3600_000);

		await seedOrgWithTask({
			orgId: ORG_NEWER_SMALL_UUID,
			clinicId: CLINIC_NEWER,
			patientId: PATIENT_NEWER,
			taskId: TASK_NEWER,
			label: "B292-Newer",
			phone: "+7 916 000-92-01",
			dueAt: newerDue,
		});
		await seedOrgWithTask({
			orgId: ORG_OLDER_LARGE_UUID,
			clinicId: CLINIC_OLDER,
			patientId: PATIENT_OLDER,
			taskId: TASK_OLDER,
			label: "B292-Older",
			phone: "+7 916 000-92-02",
			dueAt: olderDue,
		});
		await seedOrgWithTask({
			orgId: ORG_FUTURE,
			clinicId: CLINIC_FUTURE,
			patientId: PATIENT_FUTURE,
			taskId: TASK_FUTURE,
			label: "B292-Future",
			phone: "+7 916 000-92-03",
			dueAt: futureDue,
		});

		const firstPass = await dispatchDueCareTasks(now, { maxOrgs: 1, maxTasks: 1 });
		assert.deepEqual(firstPass.problems, []);
		assert.equal(firstPass.queued, 1);

		const olderAfter1 = await readTaskState(ORG_OLDER_LARGE_UUID, TASK_OLDER);
		const newerAfter1 = await readTaskState(ORG_NEWER_SMALL_UUID, TASK_NEWER);
		const futureAfter1 = await readTaskState(ORG_FUTURE, TASK_FUTURE);

		assert.equal(olderAfter1.task?.status, "queued");
		assert.equal(olderAfter1.outboxCount, 1);
		assert.equal(olderAfter1.dedupeKey, `care_task:${TASK_OLDER}`);
		assert.equal(newerAfter1.task?.status, "scheduled");
		assert.equal(newerAfter1.outboxCount, 0);
		assert.equal(futureAfter1.task?.status, "scheduled");
		assert.equal(futureAfter1.outboxCount, 0);

		const secondPass = await dispatchDueCareTasks(now, { maxOrgs: 1, maxTasks: 1 });
		assert.deepEqual(secondPass.problems, []);
		assert.equal(secondPass.queued, 1);

		const newerAfter2 = await readTaskState(ORG_NEWER_SMALL_UUID, TASK_NEWER);
		const futureAfter2 = await readTaskState(ORG_FUTURE, TASK_FUTURE);

		assert.equal(newerAfter2.task?.status, "queued");
		assert.equal(newerAfter2.outboxCount, 1);
		assert.equal(futureAfter2.task?.status, "scheduled");
		assert.equal(futureAfter2.outboxCount, 0);
	});

	test("2. equal MIN(due_at) tie-breaks deterministically by organization_id ASC under maxOrgs=1", async () => {
		assert.equal(dbAvailable, true, "PG18 is required for Batch 292 fairness tests");
		assert.ok(ORG_TIE_LOW < ORG_TIE_HIGH);

		const now = new Date();
		const sharedDue = new Date(baseDueMs - 3 * 3600_000);

		await seedOrgWithTask({
			orgId: ORG_TIE_HIGH,
			clinicId: CLINIC_TIE_HIGH,
			patientId: PATIENT_TIE_HIGH,
			taskId: TASK_TIE_HIGH,
			label: "B292-TieHigh",
			phone: "+7 916 000-92-04",
			dueAt: sharedDue,
		});
		await seedOrgWithTask({
			orgId: ORG_TIE_LOW,
			clinicId: CLINIC_TIE_LOW,
			patientId: PATIENT_TIE_LOW,
			taskId: TASK_TIE_LOW,
			label: "B292-TieLow",
			phone: "+7 916 000-92-05",
			dueAt: sharedDue,
		});

		const pass = await dispatchDueCareTasks(now, { maxOrgs: 1, maxTasks: 1 });
		assert.deepEqual(pass.problems, []);
		assert.equal(pass.queued, 1);

		const lowState = await readTaskState(ORG_TIE_LOW, TASK_TIE_LOW);
		const highState = await readTaskState(ORG_TIE_HIGH, TASK_TIE_HIGH);

		assert.equal(lowState.task?.status, "queued");
		assert.equal(lowState.outboxCount, 1);
		assert.equal(highState.task?.status, "scheduled");
		assert.equal(highState.outboxCount, 0);
	});

	test("3. PG18 FORCE RLS under NOSUPERUSER NOBYPASSRLS isolates communication_tasks and communication_outbox", async () => {
		assert.equal(dbAvailable, true, "PG18 is required for Batch 292 fairness tests");

		const selectTables = ["communication_tasks", "communication_outbox"] as const;
		const olderView = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_OLDER_LARGE_UUID, selectTables },
			async (tx) => {
				const role = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(role.rows[0], { rolsuper: false, rolbypassrls: false });

				const tasks = await tx
					.select({ id: communicationTasks.id })
					.from(communicationTasks)
					.where(inArray(communicationTasks.id, [TASK_OLDER, TASK_NEWER]));
				const outbox = await tx
					.select({ taskId: communicationOutbox.taskId })
					.from(communicationOutbox)
					.where(inArray(communicationOutbox.taskId, [TASK_OLDER, TASK_NEWER]));
				return {
					taskIds: tasks.map((r) => r.id),
					outboxTaskIds: outbox.map((r) => r.taskId),
				};
			},
		);

		assert.deepEqual(olderView.taskIds, [TASK_OLDER]);
		assert.deepEqual(olderView.outboxTaskIds, [TASK_OLDER]);
	});
});
