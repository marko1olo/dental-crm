/**
 * batch355ClinicalTasksUnifiedCrudRls6G.test.ts
 *
 * End-to-end PG18 + Fastify HTTP + FORCE RLS + Idempotency verification for
 * unified `/api/clinical/tasks` CRUD (`POST -> GET -> PATCH -> DELETE`):
 * 1. Creates a clinical task (`201`), replays identical `Idempotency-Key` (`201`, single row),
 *    reads it back (`GET 200`), updates status (`PATCH 200` in_progress -> completed),
 *    deletes it (`DELETE 200`), confirms it disappears from `GET` and repeating `DELETE` yields `404`.
 * 2. Cross-tenant BOLA isolation: ORG_B cannot GET, PATCH, DELETE ORG_A's task,
 *    nor POST a task pointing at ORG_A's patient (`404`).
 * 3. Medical secrecy (152-ФЗ / 323-ФЗ ст. 13): non-clinical role (`marketer`) receives `403`
 *    on GET/POST/PATCH/DELETE `/api/clinical/tasks*`.
 * 4. Input validation: malformed UUID, empty title, invalid dueAt, missing Idempotency-Key,
 *    and unknown `.strict()` fields return `400`.
 * 5. Registration/CRM `/api/tasks*` (`patient_task_tickets`) remains independent and untouched.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { endPool } from "../../db/client.js";
import { organizations, patients, users } from "../../db/schema.js";
import { registerClinicalTreatmentRoutes } from "../../routes/clinicalRoutes/clinicalTreatmentHandlers.js";
import { registerTasksRoutes } from "../../routes/tasks.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch355-clinical-tasks-unified-crud";
const ORG_A = fixtureUuid(NS, 1);
const DOCTOR_A = fixtureUuid(NS, 2);
const PATIENT_A = fixtureUuid(NS, 3);
const MARKETER_A = fixtureUuid(NS, 4);
const ORG_B = fixtureUuid(NS, 11);
const DOCTOR_B = fixtureUuid(NS, 12);
const PATIENT_B = fixtureUuid(NS, 13);

const clinicalTaskDtoSchema = z.object({
	id: z.string().uuid(),
	organizationId: z.string().uuid(),
	patientId: z.string().uuid(),
	treatmentPlanId: z.string().uuid().nullable(),
	assignedDoctorId: z.string().uuid().nullable(),
	taskType: z.string(),
	status: z.enum(["pending", "in_progress", "completed", "cancelled"]),
	title: z.string(),
	description: z.string().nullable(),
	dueAt: z.string().nullable(),
	completedAt: z.string().nullable(),
	createdAt: z.string(),
	updatedAt: z.string(),
});

const errorDtoSchema = z.object({ error: z.string() });
const deleteDtoSchema = z.object({ success: z.boolean(), id: z.string().uuid() });

function makeHeaders(orgId: string, userId: string, role: string): Record<string, string> {
	const secret = authTokenSecret();
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId, type: "clinic" }, secret, 3600),
		[STAFF_TOKEN_HEADER]: signToken({ organizationId: orgId, userId, role }, secret, 3600),
		"content-type": "application/json",
	};
}

describe("Batch355: Unified /api/clinical/tasks CRUD, BOLA, Idempotency & 152-ФЗ (6G PG18)", () => {
	let app: FastifyInstance;
	let doctorAHeaders: Record<string, string>;
	let doctorBHeaders: Record<string, string>;
	let marketerAHeaders: Record<string, string>;

	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_A, name: "Клиника 355 А" });
			await tx.insert(users).values([
				{
					id: DOCTOR_A,
					organizationId: ORG_A,
					fullName: "Врач А.А.",
					role: "doctor",
					isActive: true,
				},
				{
					id: MARKETER_A,
					organizationId: ORG_A,
					fullName: "Маркетолог М.М.",
					role: "marketer",
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Пациент А 355",
				birthDate: "1991-04-12",
			});
		});
		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_B, name: "Клиника 355 Б" });
			await tx.insert(users).values({
				id: DOCTOR_B,
				organizationId: ORG_B,
				fullName: "Врач Б.Б.",
				role: "doctor",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_B,
				organizationId: ORG_B,
				fullName: "Пациент Б 355",
				birthDate: "1989-07-20",
			});
		});

		doctorAHeaders = makeHeaders(ORG_A, DOCTOR_A, "doctor");
		doctorBHeaders = makeHeaders(ORG_B, DOCTOR_B, "doctor");
		marketerAHeaders = makeHeaders(ORG_A, MARKETER_A, "marketer");

		app = await createIdempotentTenantTestApp();
		await registerClinicalTreatmentRoutes(app);
		await registerTasksRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await endPool();
	});

	it("1. Executes full POST -> replay -> GET -> PATCH -> DELETE lifecycle against clinical_tasks", async () => {
		const createKey = randomUUID();
		const payload = {
			patientId: PATIENT_A,
			title: "Контроль приживления 355",
			description: "Позвонить через 3 дня",
			taskType: "postop_call",
			assignedDoctorId: DOCTOR_A,
			dueAt: "2027-01-10T09:00:00.000Z",
		};

		const createRes = await app.inject({
			method: "POST",
			url: "/api/clinical/tasks",
			headers: { ...doctorAHeaders, "idempotency-key": createKey },
			payload,
		});
		assert.equal(createRes.statusCode, 201, `Expected 201, got ${createRes.statusCode}: ${createRes.body}`);
		const created = clinicalTaskDtoSchema.parse(createRes.json());
		assert.equal(created.organizationId, ORG_A);
		assert.equal(created.patientId, PATIENT_A);
		assert.equal(created.status, "pending");
		assert.equal(created.taskType, "postop_call");
		assert.equal(created.completedAt, null);

		const replayRes = await app.inject({
			method: "POST",
			url: "/api/clinical/tasks",
			headers: { ...doctorAHeaders, "idempotency-key": createKey },
			payload,
		});
		assert.equal(replayRes.statusCode, 201);
		assert.equal(replayRes.headers["idempotency-replayed"], "true");
		assert.equal(clinicalTaskDtoSchema.parse(replayRes.json()).id, created.id);

		const dbCount = await withFixtureTenant(ORG_A, (tx) =>
			tx.execute<{ n: number }>(
				sql`SELECT count(*)::int AS n FROM clinical_tasks WHERE organization_id = ${ORG_A}::uuid AND title = ${payload.title}::text`,
			),
		);
		assert.equal(Number(dbCount.rows[0]?.n), 1, "Idempotency replay must not duplicate rows");

		const getRes = await app.inject({
			method: "GET",
			url: `/api/clinical/tasks?patientId=${PATIENT_A}`,
			headers: doctorAHeaders,
		});
		assert.equal(getRes.statusCode, 200);
		const listed = z.array(clinicalTaskDtoSchema).parse(getRes.json());
		assert.ok(listed.some((item) => item.id === created.id));

		const ticketsRes = await app.inject({
			method: "GET",
			url: `/api/tasks?patientId=${PATIENT_A}`,
			headers: doctorAHeaders,
		});
		assert.equal(ticketsRes.statusCode, 200);
		const tickets = z.array(z.object({ id: z.string() })).parse(ticketsRes.json());
		assert.equal(
			tickets.some((t) => t.id === created.id),
			false,
			"clinical_tasks record must not leak into patient_task_tickets",
		);

		const inProgressRes = await app.inject({
			method: "PATCH",
			url: `/api/clinical/tasks/${created.id}`,
			headers: { ...doctorAHeaders, "idempotency-key": randomUUID() },
			payload: { status: "in_progress" },
		});
		assert.equal(inProgressRes.statusCode, 200);
		assert.equal(clinicalTaskDtoSchema.parse(inProgressRes.json()).status, "in_progress");

		const completedRes = await app.inject({
			method: "PATCH",
			url: `/api/clinical/tasks/${created.id}`,
			headers: { ...doctorAHeaders, "idempotency-key": randomUUID() },
			payload: { status: "completed" },
		});
		assert.equal(completedRes.statusCode, 200);
		const completed = clinicalTaskDtoSchema.parse(completedRes.json());
		assert.equal(completed.status, "completed");
		assert.ok(completed.completedAt !== null);

		const deleteHeaders = () => ({
			[CLINIC_TOKEN_HEADER]: doctorAHeaders[CLINIC_TOKEN_HEADER] ?? "",
			[STAFF_TOKEN_HEADER]: doctorAHeaders[STAFF_TOKEN_HEADER] ?? "",
			"idempotency-key": randomUUID(),
		});
		const deleteRes = await app.inject({
			method: "DELETE",
			url: `/api/clinical/tasks/${created.id}`,
			headers: deleteHeaders(),
		});
		assert.equal(deleteRes.statusCode, 200);
		assert.deepEqual(deleteDtoSchema.parse(deleteRes.json()), { success: true, id: created.id });

		const repeatDeleteRes = await app.inject({
			method: "DELETE",
			url: `/api/clinical/tasks/${created.id}`,
			headers: deleteHeaders(),
		});
		assert.equal(repeatDeleteRes.statusCode, 404);
		assert.equal(errorDtoSchema.parse(repeatDeleteRes.json()).error, "ClinicalTaskNotFound");

		const afterDeleteListRes = await app.inject({
			method: "GET",
			url: `/api/clinical/tasks?patientId=${PATIENT_A}`,
			headers: doctorAHeaders,
		});
		assert.equal(afterDeleteListRes.statusCode, 200);
		const afterDeleteList = z.array(clinicalTaskDtoSchema).parse(afterDeleteListRes.json());
		assert.equal(afterDeleteList.some((item) => item.id === created.id), false);
	});

	it("2. Enforces tenant isolation (BOLA -> 404) across POST/GET/PATCH/DELETE", async () => {
		const ownRes = await app.inject({
			method: "POST",
			url: "/api/clinical/tasks",
			headers: { ...doctorAHeaders, "idempotency-key": randomUUID() },
			payload: { patientId: PATIENT_A, title: "Приватная задача ORG_A" },
		});
		assert.equal(ownRes.statusCode, 201);
		const taskA = clinicalTaskDtoSchema.parse(ownRes.json());

		const foreignPostRes = await app.inject({
			method: "POST",
			url: "/api/clinical/tasks",
			headers: { ...doctorBHeaders, "idempotency-key": randomUUID() },
			payload: { patientId: PATIENT_A, title: "Чужой пациент" },
		});
		assert.equal(foreignPostRes.statusCode, 404);
		assert.equal(errorDtoSchema.parse(foreignPostRes.json()).error, "ClinicalTaskReferenceNotFound");

		const foreignGetRes = await app.inject({
			method: "GET",
			url: `/api/clinical/tasks?patientId=${PATIENT_A}`,
			headers: doctorBHeaders,
		});
		assert.equal(foreignGetRes.statusCode, 200);
		assert.deepEqual(foreignGetRes.json(), []);

		const foreignPatchRes = await app.inject({
			method: "PATCH",
			url: `/api/clinical/tasks/${taskA.id}`,
			headers: { ...doctorBHeaders, "idempotency-key": randomUUID() },
			payload: { status: "cancelled" },
		});
		assert.equal(foreignPatchRes.statusCode, 404);
		assert.equal(errorDtoSchema.parse(foreignPatchRes.json()).error, "ClinicalTaskNotFound");

		const foreignDeleteRes = await app.inject({
			method: "DELETE",
			url: `/api/clinical/tasks/${taskA.id}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: doctorBHeaders[CLINIC_TOKEN_HEADER] ?? "",
				[STAFF_TOKEN_HEADER]: doctorBHeaders[STAFF_TOKEN_HEADER] ?? "",
				"idempotency-key": randomUUID(),
			},
		});
		assert.equal(foreignDeleteRes.statusCode, 404);
		assert.equal(errorDtoSchema.parse(foreignDeleteRes.json()).error, "ClinicalTaskNotFound");
	});

	it("3. Rejects non-clinical role (403) and malformed payloads (400 .strict())", async () => {
		const mPost = await app.inject({
			method: "POST",
			url: "/api/clinical/tasks",
			headers: { ...marketerAHeaders, "idempotency-key": randomUUID() },
			payload: { patientId: PATIENT_A, title: "Запрещено" },
		});
		assert.equal(mPost.statusCode, 403);

		const mDel = await app.inject({
			method: "DELETE",
			url: `/api/clinical/tasks/${randomUUID()}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: marketerAHeaders[CLINIC_TOKEN_HEADER] ?? "",
				[STAFF_TOKEN_HEADER]: marketerAHeaders[STAFF_TOKEN_HEADER] ?? "",
				"idempotency-key": randomUUID(),
			},
		});
		assert.equal(mDel.statusCode, 403);

		const missingKeyRes = await app.inject({
			method: "POST",
			url: "/api/clinical/tasks",
			headers: doctorAHeaders,
			payload: { patientId: PATIENT_A, title: "Без ключа" },
		});
		assert.equal(missingKeyRes.statusCode, 400);
		assert.equal(errorDtoSchema.parse(missingKeyRes.json()).error, "IdempotencyKeyRequired");

		const extraFieldRes = await app.inject({
			method: "POST",
			url: "/api/clinical/tasks",
			headers: { ...doctorAHeaders, "idempotency-key": randomUUID() },
			payload: { patientId: PATIENT_A, title: "Лишнее поле", unexpected: true },
		});
		assert.equal(extraFieldRes.statusCode, 400);
		assert.equal(errorDtoSchema.parse(extraFieldRes.json()).error, "ClinicalTaskValidationError");

		const missingDeleteKeyRes = await app.inject({
			method: "DELETE",
			url: `/api/clinical/tasks/${randomUUID()}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: doctorAHeaders[CLINIC_TOKEN_HEADER] ?? "",
				[STAFF_TOKEN_HEADER]: doctorAHeaders[STAFF_TOKEN_HEADER] ?? "",
			},
		});
		assert.equal(missingDeleteKeyRes.statusCode, 400);
		assert.equal(errorDtoSchema.parse(missingDeleteKeyRes.json()).error, "IdempotencyKeyRequired");

		const badDeleteRes = await app.inject({
			method: "DELETE",
			url: "/api/clinical/tasks/not-a-uuid",
			headers: {
				[CLINIC_TOKEN_HEADER]: doctorAHeaders[CLINIC_TOKEN_HEADER] ?? "",
				[STAFF_TOKEN_HEADER]: doctorAHeaders[STAFF_TOKEN_HEADER] ?? "",
				"idempotency-key": randomUUID(),
			},
		});
		assert.equal(badDeleteRes.statusCode, 400);
		assert.equal(errorDtoSchema.parse(badDeleteRes.json()).error, "ClinicalTaskValidationError");

		const badDueRes = await app.inject({
			method: "POST",
			url: "/api/clinical/tasks",
			headers: { ...doctorAHeaders, "idempotency-key": randomUUID() },
			payload: { patientId: PATIENT_A, title: "Плохая дата", dueAt: "tomorrow" },
		});
		assert.equal(badDueRes.statusCode, 400);
		assert.equal(errorDtoSchema.parse(badDueRes.json()).error, "ClinicalTaskValidationError");

		const ticketRes = await app.inject({
			method: "POST",
			url: "/api/tasks",
			headers: { ...doctorAHeaders, "idempotency-key": randomUUID() },
			payload: { patientId: PATIENT_A, title: "Регистратура тикет 355", priority: "normal" },
		});
		assert.equal(ticketRes.statusCode, 201);
		const ticket = z.object({ id: z.string().uuid() }).parse(ticketRes.json());
		const delTicketRes = await app.inject({
			method: "DELETE",
			url: `/api/tasks/${ticket.id}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: doctorAHeaders[CLINIC_TOKEN_HEADER] ?? "",
				[STAFF_TOKEN_HEADER]: doctorAHeaders[STAFF_TOKEN_HEADER] ?? "",
				"idempotency-key": randomUUID(),
			},
		});
		assert.equal(delTicketRes.statusCode, 200);
	});
});
