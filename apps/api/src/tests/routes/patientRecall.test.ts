/**
 * Возврат пациентов: список и приглашение.
 *
 * Проверяется то, что легко сломать незаметно: полосы по давности, исключение
 * записанных на будущее, повтор приглашения в пределах месяца, изоляция арендаторов
 * и защита PG18 FORCE RLS под NOSUPERUSER NOBYPASSRLS.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../../db/client.js";
import {
	appointments,
	auditEvents,
	chairs,
	clinics,
	communicationOutbox,
	organizations,
	patientCommunicationConsents,
	patientRecalls,
	patients,
	users,
} from "../../db/schema.js";
import { registerPatientRecallRoutes } from "../../routes/patientRecall.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const FIXTURE = "patientRecall";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const DOCTOR_ID = fixtureUuid(FIXTURE, 2);
const CHAIR_ID = fixtureUuid(FIXTURE, 3);
const CLINIC_ID = fixtureUuid(FIXTURE, 4);
const ADMIN_ID = fixtureUuid(FIXTURE, 5);
const DUE_PATIENT = fixtureUuid(FIXTURE, 0x11);
const RECENT_PATIENT = fixtureUuid(FIXTURE, 0x12);
const BOOKED_PATIENT = fixtureUuid(FIXTURE, 0x13);

const DUE_PAST_APPOINTMENT = fixtureUuid(FIXTURE, 0x21);
const RECENT_PAST_APPOINTMENT = fixtureUuid(FIXTURE, 0x22);
const BOOKED_PAST_APPOINTMENT = fixtureUuid(FIXTURE, 0x23);
const BOOKED_FUTURE_APPOINTMENT = fixtureUuid(FIXTURE, 0x24);

const OTHER_ORG_ID = fixtureUuid(FIXTURE, 0x31);
const OTHER_ADMIN_ID = fixtureUuid(FIXTURE, 0x32);
const OTHER_PATIENT_ID = fixtureUuid(FIXTURE, 0x33);

const TEST_AUTH_SECRET = "patient-recall-route-auth-secret-".padEnd(48, "x");
const ENV_KEYS = [
	"NODE_ENV",
	"AUTH_TOKEN_SECRET",
	"DENTE_DEV_ALLOW_HEADER_ORG",
	"DENTE_CLINICAL_ALLOW_UNGUARDED_READS",
	"DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS",
] as const;

const recallCandidatesResponseSchema = z.object({
	candidates: z.array(
		z.object({
			patientId: z.string(),
			band: z.string(),
			monthsSinceLastVisit: z.number(),
			cohortType: z.string().optional(),
			suggestedIntervalMonths: z.number().optional(),
			attendingDoctorName: z.string().nullable().optional(),
		}),
	),
});
const inviteDuplicateResponseSchema = z.object({
	duplicate: z.boolean(),
	message: z.string(),
});
const errorMessageResponseSchema = z.object({
	error: z.string().optional(),
	message: z.string(),
});
const statusUpdateResponseSchema = z.object({
	ok: z.boolean(),
	status: z.string(),
});

function monthsAgo(months: number): Date {
	const date = new Date();
	date.setMonth(date.getMonth() - months);
	return date;
}

describe("возврат пациентов", () => {
	let app: FastifyInstance;
	let orgHeaders: Record<string, string> = {};
	let otherOrgHeaders: Record<string, string> = {};
	let savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

	before(async () => {
		savedEnv = {
			NODE_ENV: process.env.NODE_ENV,
			AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
			DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
			DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
				process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
			DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
				process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		};
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		app = createTenantTestApp();
		await registerPatientRecallRoutes(app);

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		const dueStart = monthsAgo(9);
		const recentStart = monthsAgo(1);
		const bookedPastStart = monthsAgo(20);
		const bookedFutureStart = new Date(Date.now() + 7 * 24 * 3_600_000);

		await withFixtureTenant(ORG_ID, async () => {
			await db
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника возврата" })
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Врач Возвратов",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						fullName: "Врач Возвратов",
						role: "doctor",
						isActive: true,
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
				});
			await db
				.insert(users)
				.values({
					id: ADMIN_ID,
					organizationId: ORG_ID,
					fullName: "Администратор Возвратов",
					role: "administrator",
					isActive: true,
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						fullName: "Администратор Возвратов",
						role: "administrator",
						isActive: true,
						isMedicalWorker: false,
						canSignMedicalRecords: false,
					},
				});
			await db
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Главная",
					timezone: "Europe/Moscow",
				})
				.onConflictDoUpdate({
					target: clinics.id,
					set: {
						name: "Главная",
						timezone: "Europe/Moscow",
					},
				});
			await db
				.insert(chairs)
				.values({
					id: CHAIR_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					name: "Кресло 1",
				})
				.onConflictDoUpdate({
					target: chairs.id,
					set: {
						clinicId: CLINIC_ID,
						name: "Кресло 1",
					},
				});
			await db
				.insert(patients)
				.values([
					{
						id: DUE_PATIENT,
						organizationId: ORG_ID,
						fullName: "Давний Пациент",
						phone: "+7 916 000-09-01",
					},
					{
						id: RECENT_PATIENT,
						organizationId: ORG_ID,
						fullName: "Недавний Пациент",
						phone: "+7 916 000-09-02",
					},
					{
						id: BOOKED_PATIENT,
						organizationId: ORG_ID,
						fullName: "Уже Записан",
						phone: "+7 916 000-09-03",
					},
				])
				.onConflictDoUpdate({
					target: patients.id,
					set: {
						fullName: sql`excluded.full_name`,
						phone: sql`excluded.phone`,
						status: "active",
						mergedIntoPatientId: null,
					},
				});
			await db
				.insert(appointments)
				.values([
					{
						id: DUE_PAST_APPOINTMENT,
						organizationId: ORG_ID,
						patientId: DUE_PATIENT,
						doctorUserId: DOCTOR_ID,
						chairId: CHAIR_ID,
						status: "completed",
						startsAt: dueStart,
						endsAt: new Date(dueStart.getTime() + 3_600_000),
					},
					{
						id: RECENT_PAST_APPOINTMENT,
						organizationId: ORG_ID,
						patientId: RECENT_PATIENT,
						doctorUserId: DOCTOR_ID,
						chairId: CHAIR_ID,
						status: "completed",
						startsAt: recentStart,
						endsAt: new Date(recentStart.getTime() + 3_600_000),
					},
					{
						id: BOOKED_PAST_APPOINTMENT,
						organizationId: ORG_ID,
						patientId: BOOKED_PATIENT,
						doctorUserId: DOCTOR_ID,
						chairId: CHAIR_ID,
						status: "completed",
						startsAt: bookedPastStart,
						endsAt: new Date(bookedPastStart.getTime() + 3_600_000),
					},
					{
						id: BOOKED_FUTURE_APPOINTMENT,
						organizationId: ORG_ID,
						patientId: BOOKED_PATIENT,
						doctorUserId: DOCTOR_ID,
						chairId: CHAIR_ID,
						status: "planned",
						startsAt: bookedFutureStart,
						endsAt: new Date(bookedFutureStart.getTime() + 3_600_000),
					},
				])
				.onConflictDoUpdate({
					target: appointments.id,
					set: {
						patientId: sql`excluded.patient_id`,
						doctorUserId: sql`excluded.doctor_user_id`,
						chairId: sql`excluded.chair_id`,
						status: sql`excluded.status`,
						startsAt: sql`excluded.starts_at`,
						endsAt: sql`excluded.ends_at`,
					},
				});
		});

		await withFixtureTenant(OTHER_ORG_ID, async () => {
			await db
				.insert(organizations)
				.values({ id: OTHER_ORG_ID, name: "Соседняя клиника возврата" })
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: OTHER_ADMIN_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Администратор Соседней Клиники",
					role: "administrator",
					isActive: true,
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						fullName: "Администратор Соседней Клиники",
						role: "administrator",
						isActive: true,
						isMedicalWorker: false,
						canSignMedicalRecords: false,
					},
				});
			await db
				.insert(patients)
				.values({
					id: OTHER_PATIENT_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Пациент Соседней Клиники",
					phone: "+7 916 000-09-99",
				})
				.onConflictDoUpdate({
					target: patients.id,
					set: {
						fullName: "Пациент Соседней Клиники",
						phone: "+7 916 000-09-99",
					},
				});
		});

		const secret = authTokenSecret();
		const clinicToken = signToken({ organizationId: ORG_ID }, secret);
		const staffSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: ADMIN_ID,
				fullName: "Администратор Возвратов",
				role: "administrator",
				isMedicalWorker: false,
				canSignMedicalRecords: false,
			},
		});
		orgHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffSession.staffToken,
		};

		const otherClinicToken = signToken({ organizationId: OTHER_ORG_ID }, secret);
		const otherStaffSession = await issueStaffSession({
			organizationId: OTHER_ORG_ID,
			user: {
				id: OTHER_ADMIN_ID,
				fullName: "Администратор Соседней Клиники",
				role: "administrator",
				isMedicalWorker: false,
				canSignMedicalRecords: false,
			},
		});
		otherOrgHeaders = {
			[CLINIC_TOKEN_HEADER]: otherClinicToken,
			[STAFF_TOKEN_HEADER]: otherStaffSession.staffToken,
		};
	});

	after(async () => {
		invalidateStaffSessionCache(ADMIN_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_ADMIN_ID, OTHER_ORG_ID);
		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		await app.close();
		for (const key of ENV_KEYS) {
			const prev = savedEnv[key];
			if (prev === undefined) delete process.env[key];
			else process.env[key] = prev;
		}
		resetAuthSecretCacheForTests();
	});

	test("зовут давних, не зовут недавних и уже записанных", async () => {
		const response = await app.inject({
			method: "GET",
			url: "/api/recalls/candidates",
			headers: orgHeaders,
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = recallCandidatesResponseSchema.parse(JSON.parse(response.body));

		const ids = body.candidates.map((row) => row.patientId);
		assert.ok(
			ids.includes(DUE_PATIENT),
			`девять месяцев без осмотра — должен быть в списке: ${response.body}`,
		);
		assert.equal(ids.includes(RECENT_PATIENT), false, "был месяц назад — звать рано");
		assert.equal(
			ids.includes(BOOKED_PATIENT),
			false,
			"записан на будущее — звать не нужно",
		);

		const due = body.candidates.find((row) => row.patientId === DUE_PATIENT);
		assert.equal(due?.band, "due");
		assert.equal(due?.monthsSinceLastVisit, 9, "месяцы считаются календарно");
	});

	test("обычное приглашение на осмотр ставится в очередь с scope marketing (152-ФЗ / 38-ФЗ)", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients/recall-candidates/invite",
			headers: { ...orgHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: DUE_PATIENT,
				channel: "sms",
				body: "Пора на профилактический осмотр.",
			},
		});
		assert.equal(response.statusCode, 400, response.body);
		const body = errorMessageResponseSchema.parse(JSON.parse(response.body));
		assert.ok(body.message.toLowerCase().includes("соглас"), body.message);

		await withFixtureTenant(ORG_ID, async () => {
			await db
				.insert(patientCommunicationConsents)
				.values({
					organizationId: ORG_ID,
					patientId: DUE_PATIENT,
					channel: "sms",
					scope: "marketing",
					state: "granted",
					source: "test_seed",
				})
				.onConflictDoUpdate({
					target: [
						patientCommunicationConsents.organizationId,
						patientCommunicationConsents.patientId,
						patientCommunicationConsents.channel,
						patientCommunicationConsents.scope,
					],
					set: { state: "granted" },
				});
		});

		const consentedResponse = await app.inject({
			method: "POST",
			url: "/api/patients/recall-candidates/invite",
			headers: { ...orgHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: DUE_PATIENT,
				channel: "sms",
				body: "Пора на профилактический осмотр.",
			},
		});
		assert.equal(consentedResponse.statusCode, 200, consentedResponse.body);

		const [row] = await withFixtureTenant(ORG_ID, async () =>
			db
				.select({
					scope: communicationOutbox.scope,
					intent: communicationOutbox.intent,
				})
				.from(communicationOutbox)
				.where(eq(communicationOutbox.patientId, DUE_PATIENT)),
		);

		assert.ok(row, "сообщение не поставлено в очередь");
		assert.equal(row.scope, "marketing");
		assert.equal(row.intent, "recall");
	});

	test("повторное приглашение в том же месяце не отправляется", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients/recall-candidates/invite",
			headers: { ...orgHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: DUE_PATIENT,
				channel: "sms",
				body: "Ещё раз про осмотр.",
			},
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = inviteDuplicateResponseSchema.parse(JSON.parse(response.body));

		assert.equal(body.duplicate, true, response.body);
		assert.ok(body.message.includes("уже приглашали"), body.message);
	});

	test("канал, который не отправляется машиной, отклоняется с объяснением", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients/recall-candidates/invite",
			headers: { ...orgHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: DUE_PATIENT,
				channel: "phone",
				body: "Позвоните пациенту.",
			},
		});

		assert.equal(response.statusCode, 400, response.body);
		const body = errorMessageResponseSchema.parse(JSON.parse(response.body));
		assert.ok(body.message.includes("позвонить"), response.body);
	});

	test("кандидат содержит когорту, интервал и лечащего врача", async () => {
		const response = await app.inject({
			method: "GET",
			url: "/api/recalls/candidates",
			headers: orgHeaders,
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = recallCandidatesResponseSchema.parse(JSON.parse(response.body));

		const due = body.candidates.find((row) => row.patientId === DUE_PATIENT);
		assert.ok(due, "пациент должен быть в списке");
		assert.equal(due.cohortType, "hygiene_therapy");
		assert.equal(due.suggestedIntervalMonths, 6);
		assert.equal(due.attendingDoctorName, "Врач Возвратов");
	});

	test("переход статуса контрольного осмотра сохраняется в audit_events и возвращает 200", async () => {
		const response = await app.inject({
			method: "PATCH",
			url: `/api/recalls/${DUE_PATIENT}/status`,
			headers: { ...orgHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				status: "CONFIRMED",
				channel: "phone",
				note: "Пациент согласился на осмотр в пятницу",
			},
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = statusUpdateResponseSchema.parse(JSON.parse(response.body));
		assert.equal(body.ok, true);
		assert.equal(body.status, "CONFIRMED");

		const [audit] = await withFixtureTenant(ORG_ID, async () =>
			db
				.select({
					action: auditEvents.action,
					entityType: auditEvents.entityType,
					entityId: auditEvents.entityId,
				})
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.entityId, DUE_PATIENT),
					),
				),
		);
		assert.ok(audit, "событие аудита должно быть создано");
		assert.equal(audit.action, "RECALL_STATUS_CONFIRMED");
		assert.equal(audit.entityType, "patient_recall");
	});

	test("неавторизованный запрос со спуфингом x-organization-id отклоняется с 401", async () => {
		for (const req of [
			{ method: "GET" as const, url: "/api/recalls/candidates", headers: { [ORGANIZATION_HEADER]: ORG_ID } },
			{
				method: "POST" as const,
				url: "/api/patients/recall-candidates/invite",
				headers: { [ORGANIZATION_HEADER]: ORG_ID, "idempotency-key": generateUuidV7() },
				payload: { patientId: DUE_PATIENT, channel: "sms", body: "Без токена." },
			},
			{
				method: "PATCH" as const,
				url: `/api/recalls/${DUE_PATIENT}/status`,
				headers: { [ORGANIZATION_HEADER]: ORG_ID, "idempotency-key": generateUuidV7() },
				payload: { status: "CONFIRMED", channel: "phone" },
			},
		]) {
			const res = await app.inject(req);
			assert.equal(res.statusCode, 401, `${req.method} ${req.url}: ${res.body}`);
			assert.equal(errorMessageResponseSchema.parse(JSON.parse(res.body)).error, "AuthRequired");
		}
	});

	test("сессия OTHER_ORG со спуфингом x-organization-id=ORG_ID не видит и не меняет чужих пациентов", async () => {
		const spoofedHeaders = {
			...otherOrgHeaders,
			[ORGANIZATION_HEADER]: ORG_ID,
		};

		const candidatesRes = await app.inject({
			method: "GET",
			url: "/api/recalls/candidates",
			headers: spoofedHeaders,
		});
		assert.equal(candidatesRes.statusCode, 200, candidatesRes.body);
		const candidatesBody = recallCandidatesResponseSchema.parse(JSON.parse(candidatesRes.body));
		assert.equal(
			candidatesBody.candidates.some((item) => item.patientId === DUE_PATIENT),
			false,
		);

		const inviteRes = await app.inject({
			method: "POST",
			url: "/api/patients/recall-candidates/invite",
			headers: { ...spoofedHeaders, "idempotency-key": generateUuidV7() },
			payload: { patientId: DUE_PATIENT, channel: "sms", body: "Чужая клиника." },
		});
		assert.equal(inviteRes.statusCode, 404, inviteRes.body);
		assert.equal(errorMessageResponseSchema.parse(JSON.parse(inviteRes.body)).error, "PatientNotFound");

		const statusRes = await app.inject({
			method: "PATCH",
			url: `/api/recalls/${DUE_PATIENT}/status`,
			headers: { ...spoofedHeaders, "idempotency-key": generateUuidV7() },
			payload: { status: "CONFIRMED", channel: "phone" },
		});
		assert.equal(statusRes.statusCode, 404, statusRes.body);
		assert.equal(errorMessageResponseSchema.parse(JSON.parse(statusRes.body)).error, "PatientNotFound");
	});

	test("PG18 FORCE RLS под NOSUPERUSER NOBYPASSRLS изолирует patients, appointments, communication_outbox, patient_recalls и audit_events", async () => {
		const selectTables = [
			"patients",
			"appointments",
			"communication_outbox",
			"patient_recalls",
			"audit_events",
		] as const;

		const orgAView = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables },
			async (tx) => {
				const roleCheck = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(roleCheck.rows[0], { rolsuper: false, rolbypassrls: false });

				const ownPatients = await tx.select({ id: patients.id }).from(patients);
				const foreignPatients = await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, OTHER_PATIENT_ID));
				const ownAppointments = await tx.select({ id: appointments.id }).from(appointments);
				const ownOutbox = await tx.select({ id: communicationOutbox.id }).from(communicationOutbox).where(eq(communicationOutbox.patientId, DUE_PATIENT));
				const ownRecalls = await tx.select({ id: patientRecalls.id }).from(patientRecalls).where(eq(patientRecalls.patientId, DUE_PATIENT));
				const ownAudits = await tx.select({ id: auditEvents.id }).from(auditEvents).where(eq(auditEvents.entityId, DUE_PATIENT));
				return {
					ownPatients: ownPatients.length,
					foreignPatients: foreignPatients.length,
					ownAppointments: ownAppointments.length,
					ownOutbox: ownOutbox.length,
					ownRecalls: ownRecalls.length,
					ownAudits: ownAudits.length,
				};
			},
		);
		assert.equal(orgAView.ownPatients, 3);
		assert.equal(orgAView.foreignPatients, 0);
		assert.equal(orgAView.ownAppointments, 4);
		assert.ok(orgAView.ownOutbox >= 1);
		assert.ok(orgAView.ownRecalls >= 1);
		assert.ok(orgAView.ownAudits >= 1);

		const orgBView = await withTxLocalRlsTesterRole(
			{ tenantId: OTHER_ORG_ID, selectTables },
			async (tx) => {
				const ownPatients = await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, OTHER_PATIENT_ID));
				const foreignPatients = await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, DUE_PATIENT));
				const foreignAppointments = await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.id, DUE_PAST_APPOINTMENT));
				const foreignOutbox = await tx.select({ id: communicationOutbox.id }).from(communicationOutbox).where(eq(communicationOutbox.patientId, DUE_PATIENT));
				const foreignRecalls = await tx.select({ id: patientRecalls.id }).from(patientRecalls).where(eq(patientRecalls.patientId, DUE_PATIENT));
				const foreignAudits = await tx.select({ id: auditEvents.id }).from(auditEvents).where(eq(auditEvents.entityId, DUE_PATIENT));
				return {
					ownPatients: ownPatients.length,
					foreignPatients: foreignPatients.length,
					foreignAppointments: foreignAppointments.length,
					foreignOutbox: foreignOutbox.length,
					foreignRecalls: foreignRecalls.length,
					foreignAudits: foreignAudits.length,
				};
			},
		);
		assert.deepEqual(orgBView, {
			ownPatients: 1,
			foreignPatients: 0,
			foreignAppointments: 0,
			foreignOutbox: 0,
			foreignRecalls: 0,
			foreignAudits: 0,
		});
	});
});
