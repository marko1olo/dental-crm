import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { endPool } from "../db/client.js";
import {
	getClinicalTasksFromDb,
	insertClinicalTaskInDb,
	setClinicalTaskStatusInDb,
} from "../db/clinicalTasksQuery.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import { clinicalTasks, organizations, patients } from "../db/schema.js";
import { SyncClinicalHandlers } from "../services/sync/syncGateway/syncClinicalHandlers.js";
import { SyncEntityHandlers } from "../services/sync/syncGateway/syncEntityHandlers.js";
import { SyncStreamTransport } from "../services/sync/syncGateway/syncStreamTransport.js";
import { withTxLocalRlsTesterRole } from "./support/rlsTesterRole.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const NS = "clinicalTasks0356Parity6G";
const ORG_A = fixtureUuid(NS, 1);
const PATIENT_A = fixtureUuid(NS, 2);
const ORG_B = fixtureUuid(NS, 3);
const PATIENT_B = fixtureUuid(NS, 4);

function isIsoDate(value: unknown): value is string {
	return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function toEpochMs(value: unknown): number {
	if (value instanceof Date) return value.getTime();
	if (typeof value === "string") return Date.parse(value);
	return Number.NaN;
}

describe("DDL 0356 clinical_tasks parity, index dedup & FORCE RLS (6G)", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_A, name: "Клиника 0356 А" });
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Тестов Адам 0356",
				birthDate: "1990-02-02",
			});
		});
		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_B, name: "Клиника 0356 Б" });
			await tx.insert(patients).values({
				id: PATIENT_B,
				organizationId: ORG_B,
				fullName: "Чужой Борис 0356",
				birthDate: "1985-03-03",
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await endPool();
	});

	it("1. Drizzle tx.select().from(clinicalTasks) returns completedAt and updatedAt without 42703", async () => {
		const taskId = fixtureUuid(NS, 101);
		const inserted = await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(clinicalTasks).values({
				id: taskId,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				taskType: "recall",
				status: "pending",
				title: "Контрольный осмотр 0356",
			});
			const [row] = await tx
				.select()
				.from(clinicalTasks)
				.where(
					and(
						eq(clinicalTasks.organizationId, ORG_A),
						eq(clinicalTasks.id, taskId),
					),
				);
			return row;
		});

		assert.ok(inserted, "Drizzle full-row select must return inserted task");
		assert.equal(inserted.id, taskId);
		assert.equal(inserted.completedAt, null);
		assert.ok(inserted.updatedAt instanceof Date, "updatedAt must be a Date instance");
		assert.ok(inserted.createdAt instanceof Date, "createdAt must be a Date instance");
	});

	it("2. setClinicalTaskStatusInDb sets completedAt on completed, preserves it on idempotent retry, clears it on reopen, and always advances updatedAt", async () => {
		const created = await insertClinicalTaskInDb(ORG_A, {
			patientId: PATIENT_A,
			taskType: "prosthetics_handoff",
			title: "Передача в ортопедию 0356",
			description: "Проверка переходов статуса",
		});
		assert.equal(created.status, "pending");
		assert.equal(created.completedAt, null);
		assert.ok(isIsoDate(created.updatedAt), "insert must return updatedAt ISO");

		const createdUpdatedMs = Date.parse(created.updatedAt);

		const completed = await setClinicalTaskStatusInDb(ORG_A, created.id, "completed");
		assert.ok(completed);
		assert.equal(completed.status, "completed");
		assert.ok(isIsoDate(completed.completedAt), "completedAt must be set when status=completed");
		assert.ok(isIsoDate(completed.updatedAt), "updatedAt must be set when status=completed");
		const firstCompletedAt = completed.completedAt;
		const completedUpdatedMs = Date.parse(completed.updatedAt);
		assert.ok(
			completedUpdatedMs > createdUpdatedMs,
			`updatedAt must advance on completed transition (${completed.updatedAt} > ${created.updatedAt})`,
		);

		const repeated = await setClinicalTaskStatusInDb(ORG_A, created.id, "completed");
		assert.ok(repeated);
		assert.equal(repeated.completedAt, firstCompletedAt, "idempotent retry must keep original completedAt");
		assert.ok(Date.parse(repeated.updatedAt) > completedUpdatedMs, "updatedAt must advance on retry");

		const reopened = await setClinicalTaskStatusInDb(ORG_A, created.id, "pending");
		assert.ok(reopened);
		assert.equal(reopened.status, "pending");
		assert.equal(reopened.completedAt, null, "completedAt must reset to null when reopened to pending");
		assert.ok(Date.parse(reopened.updatedAt) > Date.parse(repeated.updatedAt));

		const cancelled = await setClinicalTaskStatusInDb(ORG_A, created.id, "cancelled");
		assert.ok(cancelled);
		assert.equal(cancelled.status, "cancelled");
		assert.equal(cancelled.completedAt, null);
		assert.ok(Date.parse(cancelled.updatedAt) > Date.parse(reopened.updatedAt));

		const listed = await getClinicalTasksFromDb(ORG_A, PATIENT_A);
		const fromList = listed.find((t) => t.id === created.id);
		assert.ok(fromList);
		assert.deepEqual(fromList, cancelled);

		const directCompleted = await insertClinicalTaskInDb(ORG_A, {
			patientId: PATIENT_A,
			taskType: "recall",
			title: "Сразу завершённая задача 0356",
			status: "completed",
		});
		assert.equal(directCompleted.status, "completed");
		assert.ok(isIsoDate(directCompleted.completedAt), "inserting completed task must populate completedAt");
		assert.ok(isIsoDate(directCompleted.updatedAt));

		const crossOrgAttempt = await setClinicalTaskStatusInDb(ORG_B, created.id, "in_progress");
		assert.equal(crossOrgAttempt, null, "foreign org must not mutate task");
	});

	it("3. Sync handlers maintain completedAt/updatedAt across insert, status toggle, soft-cancel and pullChanges", async () => {
		const syncTaskId = fixtureUuid(NS, 201);
		const baseIso = new Date().toISOString();

		const createdRes = await withTenantWriteCtx(ORG_A, (tx) =>
			SyncClinicalHandlers.handleClinicalTaskMutation(
				tx,
				ORG_A,
				{
					mutationId: `mut-create-${randomUUID()}`,
					idempotencyKey: randomUUID(),
					payloadHash: "h1",
					entityKind: "clinical_task",
					entityId: syncTaskId,
					action: "create",
					payload: {
						patientId: PATIENT_A,
						taskType: "follow_up",
						status: "completed",
						title: "Синк завершённой задачи",
					},
					updatedAt: baseIso,
				},
				"client-0356",
			),
		);
		assert.equal(createdRes.status, "applied");
		assert.ok(createdRes.entity.completedAt instanceof Date || isIsoDate(createdRes.entity.completedAt));
		assert.ok(createdRes.entity.updatedAt instanceof Date || isIsoDate(createdRes.entity.updatedAt));

		const createdUpdatedAt = toEpochMs(createdRes.entity.updatedAt);
		await new Promise((resolve) => setTimeout(resolve, 10));

		const reopenedRes = await withTenantWriteCtx(ORG_A, (tx) =>
			SyncClinicalHandlers.handleClinicalTaskMutation(
				tx,
				ORG_A,
				{
					mutationId: `mut-reopen-${randomUUID()}`,
					idempotencyKey: randomUUID(),
					payloadHash: "h2",
					entityKind: "clinical_task",
					entityId: syncTaskId,
					action: "update",
					payload: {
						status: "pending",
					},
					updatedAt: new Date(Date.now() + 1000).toISOString(),
				},
				"client-0356",
			),
		);
		assert.equal(reopenedRes.entity.status, "pending");
		assert.equal(reopenedRes.entity.completedAt, null);
		assert.ok(toEpochMs(reopenedRes.entity.updatedAt) > createdUpdatedAt);

		await new Promise((resolve) => setTimeout(resolve, 10));

		const softDeleted = await withTenantWriteCtx(ORG_A, (tx) =>
			SyncEntityHandlers.handleDeleteMutation(tx, ORG_A, {
				mutationId: `mut-del-${randomUUID()}`,
				idempotencyKey: randomUUID(),
				payloadHash: "h3",
				entityKind: "clinical_task",
				entityId: syncTaskId,
				action: "delete",
				payload: { reason: "Отмена проверки 0356" },
				updatedAt: new Date(Date.now() + 2000).toISOString(),
			}),
		);
		assert.equal(softDeleted.status, "applied");

		const [afterDelete] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(clinicalTasks)
				.where(and(eq(clinicalTasks.organizationId, ORG_A), eq(clinicalTasks.id, syncTaskId))),
		);
		assert.ok(afterDelete);
		assert.equal(afterDelete.status, "cancelled");
		assert.equal(afterDelete.completedAt, null);
		assert.ok(
			afterDelete.updatedAt.getTime() > toEpochMs(reopenedRes.entity.updatedAt),
		);

		const pulled = await SyncStreamTransport.pullChanges(ORG_A, undefined, { limit: 100 });
		const pulledTask = (pulled.clinicalTasks ?? []).find(
			(row) => row && typeof row === "object" && "id" in row && row.id === syncTaskId,
		);
		assert.ok(pulledTask && typeof pulledTask === "object");
		assert.ok("completedAt" in pulledTask, "pullChanges must include completedAt");
		assert.ok("updatedAt" in pulledTask, "pullChanges must include updatedAt");
	});

	it("4. FORCE RLS isolates tenants under tx-local unprivileged role (0 foreign rows, 42501 on cross-tenant write)", async () => {
		const taskAId = fixtureUuid(NS, 301);
		const taskBId = fixtureUuid(NS, 302);
		await withFixtureTenant(ORG_A, (tx) =>
			tx.insert(clinicalTasks).values({
				id: taskAId,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				taskType: "recall",
				title: "Секретная задача А",
			}),
		);
		await withFixtureTenant(ORG_B, (tx) =>
			tx.insert(clinicalTasks).values({
				id: taskBId,
				organizationId: ORG_B,
				patientId: PATIENT_B,
				taskType: "recall",
				title: "Секретная задача Б",
			}),
		);

		const rlsMeta = await withFixtureTenant(ORG_B, async (tx) => {
			const meta = await tx.execute<{
				relrowsecurity: boolean;
				relforcerowsecurity: boolean;
			}>(sql`
				SELECT relrowsecurity, relforcerowsecurity
				FROM pg_class
				WHERE relname = 'clinical_tasks' AND relnamespace = 'public'::regnamespace
			`);
			const policies = await tx.execute<{
				policyname: string;
				with_check: string | null;
			}>(sql`
				SELECT policyname, with_check
				FROM pg_policies
				WHERE schemaname = 'public' AND tablename = 'clinical_tasks'
			`);
			return { table: meta.rows[0], policies: policies.rows };
		});
		assert.equal(rlsMeta.table?.relrowsecurity, true);
		assert.equal(rlsMeta.table?.relforcerowsecurity, true);
		assert.ok(rlsMeta.policies.length >= 1);
		for (const pol of rlsMeta.policies) {
			assert.ok(pol.with_check && !pol.with_check.includes("superuser_bypass"));
		}

		// Anti-tautology: unscoped query without app.current_tenant must fail closed (0 rows)
		const unscopedRows = await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: ["clinical_tasks"] },
			async (tx) => {
				const roleFlags = await tx.execute<{
					rolsuper: boolean;
					rolbypassrls: boolean;
				}>(sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`);
				assert.deepEqual(roleFlags.rows[0], { rolsuper: false, rolbypassrls: false });
				return tx.select({ id: clinicalTasks.id }).from(clinicalTasks).where(eq(clinicalTasks.id, taskAId));
			},
		);
		assert.equal(unscopedRows.length, 0, "Empty tenant context must see 0 clinical_tasks rows");

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_B,
				selectTables: ["clinical_tasks"],
				insertTables: ["clinical_tasks"],
			},
			async (tx) => {
				const roleFlags = await tx.execute<{
					rolsuper: boolean;
					rolbypassrls: boolean;
				}>(sql`
					SELECT rolsuper, rolbypassrls
					FROM pg_roles
					WHERE rolname = current_user
				`);
				assert.equal(roleFlags.rows[0]?.rolsuper, false);
				assert.equal(roleFlags.rows[0]?.rolbypassrls, false);

				const visibleForeign = await tx
					.select({ id: clinicalTasks.id })
					.from(clinicalTasks)
					.where(eq(clinicalTasks.id, taskAId));
				assert.equal(visibleForeign.length, 0, "tx-local RLS role in ORG_B must see 0 rows of ORG_A");

				const visibleOwn = await tx
					.select({ id: clinicalTasks.id })
					.from(clinicalTasks)
					.where(eq(clinicalTasks.id, taskBId));
				assert.equal(visibleOwn.length, 1);

				await tx.execute(sql`SAVEPOINT cross_tenant_insert`);
				await assert.rejects(
					async () => {
						await tx.insert(clinicalTasks).values({
							id: randomUUID(),
							organizationId: ORG_A,
							patientId: PATIENT_A,
							taskType: "recall",
							title: "Запрещённая вставка",
						});
					},
					(err: unknown) => {
						const code =
							typeof err === "object" && err !== null && "code" in err
								? String(err.code)
								: typeof err === "object" &&
									  err !== null &&
									  "cause" in err &&
									  typeof err.cause === "object" &&
									  err.cause !== null &&
									  "code" in err.cause
									? String(err.cause.code)
									: "";
						return code === "42501";
					},
				);
				await tx.execute(sql`ROLLBACK TO SAVEPOINT cross_tenant_insert`);
				await tx.execute(sql`RELEASE SAVEPOINT cross_tenant_insert`);
			},
		);
	});

	it("5. pg_indexes has zero duplicate indexes on (assigned_doctor_id) and (treatment_plan_id)", async () => {
		const idxs = await withTenantReadCtx(ORG_A, async (tx) => {
			const res = await tx.execute<{ indexname: string; indexdef: string }>(sql`
				SELECT indexname, indexdef
				FROM pg_indexes
				WHERE schemaname = 'public' AND tablename = 'clinical_tasks'
				ORDER BY indexname
			`);
			return res.rows;
		});

		const names = idxs.map((r) => r.indexname);
		assert.ok(!names.includes("idx_clinical_tasks_assigned_doctor"));
		assert.ok(!names.includes("idx_clinical_tasks_treatment_plan"));
		assert.ok(names.includes("clinical_tasks_assigned_doctor_id_idx"));
		assert.ok(names.includes("clinical_tasks_treatment_plan_id_idx"));

		const doctorIdxCount = idxs.filter((r) =>
			/\(\s*assigned_doctor_id\s*\)\s*$/i.test(r.indexdef),
		).length;
		const planIdxCount = idxs.filter((r) =>
			/\(\s*treatment_plan_id\s*\)\s*$/i.test(r.indexdef),
		).length;
		assert.equal(doctorIdxCount, 1, `Expected 1 index on (assigned_doctor_id), got ${doctorIdxCount}`);
		assert.equal(planIdxCount, 1, `Expected 1 index on (treatment_plan_id), got ${planIdxCount}`);
		assert.deepEqual(names, [
			"clinical_tasks_assigned_doctor_id_idx",
			"clinical_tasks_organizationId_idx",
			"clinical_tasks_patientId_idx",
			"clinical_tasks_pkey",
			"clinical_tasks_treatment_plan_id_idx",
		]);
	});
});
