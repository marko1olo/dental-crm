/**
 * Маршрут подбора кандидатов на освободившееся окно.
 *
 * Проверяется поведение целиком: кого маршрут пускает, кому отказывает, в каком
 * порядке возвращает людей, защита от гонки, строгая изоляция арендаторов и
 * PG18 FORCE RLS под NOSUPERUSER NOBYPASSRLS.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../../db/client.js";
import {
	appointments,
	appointmentWaitlists,
	chairs,
	clinics,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { registerAppointmentsRoutes } from "../../routes/appointments.js";
import { registerWaitlistRoutes } from "../../routes/waitlist.js";
import { registerWaitlistMatchRoutes } from "../../routes/waitlistMatches.js";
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

const FIXTURE = "waitlistMatches";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const OTHER_ORG = fixtureUuid(FIXTURE, 2);
const DOCTOR_A = fixtureUuid(FIXTURE, 0x11);
const DOCTOR_B = fixtureUuid(FIXTURE, 0x12);
const CHAIR_ID = fixtureUuid(FIXTURE, 0x13);
const CLINIC_ID = fixtureUuid(FIXTURE, 0x14);
const CANCELLED_PATIENT = fixtureUuid(FIXTURE, 0x21);
const BEST_MATCH = fixtureUuid(FIXTURE, 0x22);
const OTHER_DOCTOR_WAITER = fixtureUuid(FIXTURE, 0x23);
const URGENT_WRONG_TIME = fixtureUuid(FIXTURE, 0x24);

const CANCELLED_APPOINTMENT = fixtureUuid(FIXTURE, 0x31);
const ACTIVE_APPOINTMENT = fixtureUuid(FIXTURE, 0x32);
const PAST_CANCELLED = fixtureUuid(FIXTURE, 0x33);

const WAIT_BEST = fixtureUuid(FIXTURE, 0x41);
const WAIT_OTHER_DOCTOR = fixtureUuid(FIXTURE, 0x42);
const WAIT_URGENT = fixtureUuid(FIXTURE, 0x43);

const OTHER_WAITLIST_ID = fixtureUuid(FIXTURE, 0x97);
const OTHER_PATIENT_ID = fixtureUuid(FIXTURE, 0x98);
const OTHER_DOCTOR = fixtureUuid(FIXTURE, 0x99);

const TEST_AUTH_SECRET = "waitlist-matches-route-auth-secret-".padEnd(48, "x");
const ENV_KEYS = [
	"NODE_ENV",
	"AUTH_TOKEN_SECRET",
	"DENTE_DEV_ALLOW_HEADER_ORG",
	"DENTE_CLINICAL_ALLOW_UNGUARDED_READS",
	"DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS",
	"DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS",
] as const;

const matchesResponseSchema = z.object({
	matches: z.array(
		z.object({
			patientId: z.string(),
			sameDoctor: z.boolean(),
			timeFits: z.boolean(),
			priorityLevel: z.string(),
			reason: z.string(),
		}),
	),
	slot: z.object({
		from: z.string(),
		doctorName: z.string().nullable(),
	}),
});
const waitlistListSchema = z.array(
	z.object({
		id: z.string(),
		status: z.string(),
	}),
);
const messageErrorSchema = z.object({
	error: z.string().optional(),
	code: z.string().optional(),
	message: z.string(),
});

/** Завтра в 10:00 по московскому времени (Europe/Moscow) — окно, которое освободилось. */
function tomorrowAt(hour: number): Date {
	const tomorrow = new Date();
	tomorrow.setDate(tomorrow.getDate() + 1);
	const y = tomorrow.getFullYear();
	const m = String(tomorrow.getMonth() + 1).padStart(2, "0");
	const d = String(tomorrow.getDate()).padStart(2, "0");
	const h = String(hour).padStart(2, "0");
	return new Date(`${y}-${m}-${d}T${h}:00:00+03:00`);
}

describe("подбор на освободившееся окно", () => {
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
			DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS:
				process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS,
		};
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		app = createTenantTestApp();
		await registerWaitlistRoutes(app);
		await registerWaitlistMatchRoutes(app);
		await registerAppointmentsRoutes(app);

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG]);

		await withFixtureTenant(OTHER_ORG, async () => {
			await db
				.insert(organizations)
				.values({ id: OTHER_ORG, name: "Соседняя клиника" })
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: OTHER_DOCTOR,
					organizationId: OTHER_ORG,
					fullName: "Врач Соседний",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						fullName: "Врач Соседний",
						role: "doctor",
						isActive: true,
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
				});
			await db
				.insert(patients)
				.values({
					id: OTHER_PATIENT_ID,
					organizationId: OTHER_ORG,
					fullName: "Пациент Соседний",
					phone: "+7 916 000-08-99",
				})
				.onConflictDoUpdate({
					target: patients.id,
					set: {
						fullName: "Пациент Соседний",
						phone: "+7 916 000-08-99",
					},
				});
			await db
				.insert(appointmentWaitlists)
				.values({
					id: OTHER_WAITLIST_ID,
					organizationId: OTHER_ORG,
					patientId: OTHER_PATIENT_ID,
					preferredDoctorId: OTHER_DOCTOR,
					priorityLevel: "medium",
					preferredTimeRanges: ["10:00-12:00"],
					status: "waiting",
				})
				.onConflictDoUpdate({
					target: appointmentWaitlists.id,
					set: {
						patientId: OTHER_PATIENT_ID,
						preferredDoctorId: OTHER_DOCTOR,
						priorityLevel: "medium",
						preferredTimeRanges: ["10:00-12:00"],
						status: "waiting",
					},
				});
		});

		const cancelledStart = tomorrowAt(10);
		const activeStart = tomorrowAt(12);
		const pastStart = new Date(Date.now() - 3 * 24 * 3_600_000);

		await withFixtureTenant(ORG_ID, async () => {
			await db
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника листа ожидания" })
				.onConflictDoNothing();
			await db
				.insert(users)
				.values([
					{
						id: DOCTOR_A,
						organizationId: ORG_ID,
						fullName: "Врач Первый",
						role: "doctor",
						isActive: true,
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
					{
						id: DOCTOR_B,
						organizationId: ORG_ID,
						fullName: "Врач Второй",
						role: "doctor",
						isActive: true,
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
				])
				.onConflictDoUpdate({
					target: users.id,
					set: {
						fullName: sql`excluded.full_name`,
						role: "doctor",
						isActive: true,
						isMedicalWorker: true,
						canSignMedicalRecords: true,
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
					name: "Кресло",
				})
				.onConflictDoUpdate({
					target: chairs.id,
					set: {
						clinicId: CLINIC_ID,
						name: "Кресло",
					},
				});
			await db
				.insert(patients)
				.values([
					{
						id: CANCELLED_PATIENT,
						organizationId: ORG_ID,
						fullName: "Отменивший Пациент",
						phone: "+7 916 000-08-01",
					},
					{
						id: BEST_MATCH,
						organizationId: ORG_ID,
						fullName: "Подходящий Пациент",
						phone: "+7 916 000-08-02",
					},
					{
						id: OTHER_DOCTOR_WAITER,
						organizationId: ORG_ID,
						fullName: "Ждёт Другого",
						phone: "+7 916 000-08-03",
					},
					{
						id: URGENT_WRONG_TIME,
						organizationId: ORG_ID,
						fullName: "Срочный Неудобный",
						phone: "+7 916 000-08-04",
					},
				])
				.onConflictDoUpdate({
					target: patients.id,
					set: {
						fullName: sql`excluded.full_name`,
						phone: sql`excluded.phone`,
					},
				});
			await db
				.insert(appointments)
				.values([
					{
						id: CANCELLED_APPOINTMENT,
						organizationId: ORG_ID,
						patientId: CANCELLED_PATIENT,
						doctorUserId: DOCTOR_A,
						chairId: CHAIR_ID,
						status: "cancelled",
						startsAt: cancelledStart,
						endsAt: new Date(cancelledStart.getTime() + 3_600_000),
					},
					{
						id: ACTIVE_APPOINTMENT,
						organizationId: ORG_ID,
						patientId: CANCELLED_PATIENT,
						doctorUserId: DOCTOR_A,
						chairId: CHAIR_ID,
						status: "planned",
						startsAt: activeStart,
						endsAt: new Date(activeStart.getTime() + 3_600_000),
					},
					{
						id: PAST_CANCELLED,
						organizationId: ORG_ID,
						patientId: CANCELLED_PATIENT,
						doctorUserId: DOCTOR_A,
						chairId: CHAIR_ID,
						status: "cancelled",
						startsAt: pastStart,
						endsAt: new Date(pastStart.getTime() + 3_600_000),
					},
				])
				.onConflictDoUpdate({
					target: appointments.id,
					set: {
						status: sql`excluded.status`,
						startsAt: sql`excluded.starts_at`,
						endsAt: sql`excluded.ends_at`,
						patientId: sql`excluded.patient_id`,
						doctorUserId: sql`excluded.doctor_user_id`,
						chairId: sql`excluded.chair_id`,
					},
				});
			await db
				.insert(appointmentWaitlists)
				.values([
					{
						id: WAIT_BEST,
						organizationId: ORG_ID,
						patientId: BEST_MATCH,
						preferredDoctorId: DOCTOR_A,
						priorityLevel: "medium",
						preferredTimeRanges: ["09:00-13:00"],
						status: "waiting",
					},
					{
						id: WAIT_OTHER_DOCTOR,
						organizationId: ORG_ID,
						patientId: OTHER_DOCTOR_WAITER,
						preferredDoctorId: DOCTOR_B,
						priorityLevel: "medium",
						preferredTimeRanges: ["09:00-13:00"],
						status: "waiting",
					},
					{
						id: WAIT_URGENT,
						organizationId: ORG_ID,
						patientId: URGENT_WRONG_TIME,
						preferredDoctorId: DOCTOR_A,
						priorityLevel: "high",
						preferredTimeRanges: ["18:00-20:00"],
						status: "waiting",
					},
				])
				.onConflictDoUpdate({
					target: appointmentWaitlists.id,
					set: {
						status: sql`excluded.status`,
						preferredDoctorId: sql`excluded.preferred_doctor_id`,
						priorityLevel: sql`excluded.priority_level`,
						preferredTimeRanges: sql`excluded.preferred_time_ranges`,
					},
				});
		});

		const secret = authTokenSecret();
		const clinicToken = signToken({ organizationId: ORG_ID }, secret);
		const staffSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: DOCTOR_A,
				fullName: "Врач Первый",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		orgHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffSession.staffToken,
		};

		const otherClinicToken = signToken({ organizationId: OTHER_ORG }, secret);
		const otherStaffSession = await issueStaffSession({
			organizationId: OTHER_ORG,
			user: {
				id: OTHER_DOCTOR,
				fullName: "Врач Соседний",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		otherOrgHeaders = {
			[CLINIC_TOKEN_HEADER]: otherClinicToken,
			[STAFF_TOKEN_HEADER]: otherStaffSession.staffToken,
		};
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_A, ORG_ID);
		invalidateStaffSessionCache(OTHER_DOCTOR, OTHER_ORG);
		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG]);
		await app.close();
		for (const key of ENV_KEYS) {
			const prev = savedEnv[key];
			if (prev === undefined) delete process.env[key];
			else process.env[key] = prev;
		}
		resetAuthSecretCacheForTests();
	});

	test("первым идёт тот, кому окно действительно подходит", async () => {
		const response = await app.inject({
			method: "GET",
			url: `/api/appointments/${CANCELLED_APPOINTMENT}/waitlist-matches`,
			headers: orgHeaders,
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = matchesResponseSchema.parse(JSON.parse(response.body));

		assert.equal(body.matches.length, 3, response.body);
		const first = body.matches[0];
		assert.ok(first);
		assert.equal(
			first.patientId,
			BEST_MATCH,
			"тот же врач и подходящее время должны быть первыми",
		);
		assert.equal(first.sameDoctor, true);
		assert.equal(first.timeFits, true);
		assert.ok(first.reason.includes("этого же врача"), first.reason);
		assert.equal(body.slot.from, "10:00");
		assert.equal(body.slot.doctorName, "Врач Первый");
	});

	test("срочный, но с неподходящим временем, не вытесняет подходящего", async () => {
		const response = await app.inject({
			method: "GET",
			url: `/api/appointments/${CANCELLED_APPOINTMENT}/waitlist-matches`,
			headers: orgHeaders,
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = matchesResponseSchema.parse(JSON.parse(response.body));

		const urgentIndex = body.matches.findIndex(
			(match) => match.patientId === URGENT_WRONG_TIME,
		);
		const bestIndex = body.matches.findIndex(
			(match) => match.patientId === BEST_MATCH,
		);
		assert.ok(
			bestIndex < urgentIndex,
			"срочность не важнее того, подходит ли человеку это время",
		);
	});

	test("по живому приёму подбор запрещён и объяснён", async () => {
		const response = await app.inject({
			method: "GET",
			url: `/api/appointments/${ACTIVE_APPOINTMENT}/waitlist-matches`,
			headers: orgHeaders,
		});
		assert.equal(response.statusCode, 400, response.body);
		const body = messageErrorSchema.parse(JSON.parse(response.body));
		assert.ok(body.message.includes("ещё занято"), body.message);
	});

	test("окно в прошлом предлагать некому", async () => {
		const response = await app.inject({
			method: "GET",
			url: `/api/appointments/${PAST_CANCELLED}/waitlist-matches`,
			headers: orgHeaders,
		});
		assert.equal(response.statusCode, 400, response.body);
		const body = messageErrorSchema.parse(JSON.parse(response.body));
		assert.ok(body.message.includes("в прошлом"), response.body);
	});

	test("приём чужой клиники не находится", async () => {
		const response = await app.inject({
			method: "GET",
			url: `/api/appointments/${CANCELLED_APPOINTMENT}/waitlist-matches`,
			headers: otherOrgHeaders,
		});
		assert.equal(response.statusCode, 404, response.body);
	});

	test("GET /api/waitlist возвращает записи со статусом waiting (не отсекает дефолтный статус)", async () => {
		const response = await app.inject({
			method: "GET",
			url: "/api/waitlist",
			headers: orgHeaders,
		});
		assert.equal(response.statusCode, 200, response.body);
		const items = waitlistListSchema.parse(JSON.parse(response.body));
		assert.ok(items.length >= 3, "Должны вернуться все 3 записи листа ожидания");
		assert.equal(
			items.some((i) => i.id === WAIT_BEST && i.status === "waiting"),
			true,
			"Запись со статусом waiting должна присутствовать в ответе",
		);
	});

	test("посадка в окно с expectedCurrentStatus защищает от гонки и возвращает 409 при занятом окне", async () => {
		const firstClaim = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${CANCELLED_APPOINTMENT}`,
			headers: { ...orgHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: BEST_MATCH,
				status: "planned",
				expectedCurrentStatus: ["cancelled", "no_show"],
				reason: "Посадка из листа ожидания Администратор А",
			},
		});
		assert.equal(firstClaim.statusCode, 200, firstClaim.body);

		const secondClaim = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${CANCELLED_APPOINTMENT}`,
			headers: { ...orgHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: OTHER_DOCTOR_WAITER,
				status: "planned",
				expectedCurrentStatus: ["cancelled", "no_show"],
				reason: "Посадка из листа ожидания Администратор Б",
			},
		});
		assert.equal(secondClaim.statusCode, 409, secondClaim.body);
		const err = messageErrorSchema.parse(JSON.parse(secondClaim.body));
		assert.ok(
			err.message.includes("уже занят") || err.message.includes("больше не свободен"),
			"Сообщение об ошибке должно объяснять конфликт одновременного занятия окна",
		);
	});

	test("неавторизованный запрос со спуфингом x-organization-id отклоняется с 401", async () => {
		for (const req of [
			{
				method: "GET" as const,
				url: `/api/appointments/${CANCELLED_APPOINTMENT}/waitlist-matches`,
				headers: { [ORGANIZATION_HEADER]: ORG_ID },
			},
			{
				method: "GET" as const,
				url: "/api/waitlist",
				headers: { [ORGANIZATION_HEADER]: ORG_ID },
			},
			{
				method: "PATCH" as const,
				url: `/api/appointments/${CANCELLED_APPOINTMENT}`,
				headers: {
					[ORGANIZATION_HEADER]: ORG_ID,
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					patientId: BEST_MATCH,
					status: "planned",
					expectedCurrentStatus: ["cancelled", "no_show"],
				},
			},
		]) {
			const res = await app.inject(req);
			assert.equal(res.statusCode, 401, `${req.method} ${req.url}: ${res.body}`);
			assert.equal(messageErrorSchema.parse(JSON.parse(res.body)).error, "AuthRequired");
		}
	});

	test("сессия OTHER_ORG со спуфингом x-organization-id=ORG_ID строго изолирована", async () => {
		const spoofedHeaders = {
			...otherOrgHeaders,
			[ORGANIZATION_HEADER]: ORG_ID,
		};

		const matchesRes = await app.inject({
			method: "GET",
			url: `/api/appointments/${CANCELLED_APPOINTMENT}/waitlist-matches`,
			headers: spoofedHeaders,
		});
		assert.equal(matchesRes.statusCode, 404, matchesRes.body);
		assert.equal(messageErrorSchema.parse(JSON.parse(matchesRes.body)).error, "AppointmentNotFound");

		const waitlistRes = await app.inject({
			method: "GET",
			url: "/api/waitlist",
			headers: spoofedHeaders,
		});
		assert.equal(waitlistRes.statusCode, 200, waitlistRes.body);
		const items = waitlistListSchema.parse(JSON.parse(waitlistRes.body));
		assert.equal(items.some((item) => item.id === WAIT_BEST), false);
		assert.equal(items.some((item) => item.id === WAIT_OTHER_DOCTOR), false);
		assert.equal(items.some((item) => item.id === WAIT_URGENT), false);
		assert.equal(items.some((item) => item.id === OTHER_WAITLIST_ID), true);

		const patchRes = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${CANCELLED_APPOINTMENT}`,
			headers: { ...spoofedHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: OTHER_PATIENT_ID,
				status: "planned",
				expectedCurrentStatus: ["cancelled", "no_show"],
			},
		});
		assert.equal(patchRes.statusCode, 404, patchRes.body);
		assert.equal(messageErrorSchema.parse(JSON.parse(patchRes.body)).code, "AppointmentNotFound");
	});

	test("PG18 FORCE RLS под NOSUPERUSER NOBYPASSRLS изолирует appointments, appointment_waitlists и patients", async () => {
		const selectTables = ["appointments", "appointment_waitlists", "patients"] as const;

		const orgAView = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables },
			async (tx) => {
				const roleCheck = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(roleCheck.rows[0], { rolsuper: false, rolbypassrls: false });

				const ownAppointments = await tx.select({ id: appointments.id }).from(appointments);
				const ownWaitlists = await tx.select({ id: appointmentWaitlists.id }).from(appointmentWaitlists);
				const foreignWaitlists = await tx.select({ id: appointmentWaitlists.id }).from(appointmentWaitlists).where(eq(appointmentWaitlists.id, OTHER_WAITLIST_ID));
				const ownPatients = await tx.select({ id: patients.id }).from(patients);
				const foreignPatients = await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, OTHER_PATIENT_ID));
				return {
					ownAppointments: ownAppointments.length,
					ownWaitlists: ownWaitlists.length,
					foreignWaitlists: foreignWaitlists.length,
					ownPatients: ownPatients.length,
					foreignPatients: foreignPatients.length,
				};
			},
		);
		assert.deepEqual(orgAView, {
			ownAppointments: 3,
			ownWaitlists: 3,
			foreignWaitlists: 0,
			ownPatients: 4,
			foreignPatients: 0,
		});

		const orgBView = await withTxLocalRlsTesterRole(
			{ tenantId: OTHER_ORG, selectTables },
			async (tx) => {
				const foreignAppointments = await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.id, CANCELLED_APPOINTMENT));
				const ownWaitlists = await tx.select({ id: appointmentWaitlists.id }).from(appointmentWaitlists).where(eq(appointmentWaitlists.id, OTHER_WAITLIST_ID));
				const foreignWaitlists = await tx.select({ id: appointmentWaitlists.id }).from(appointmentWaitlists).where(eq(appointmentWaitlists.id, WAIT_BEST));
				const ownPatients = await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, OTHER_PATIENT_ID));
				const foreignPatients = await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, BEST_MATCH));
				return {
					foreignAppointments: foreignAppointments.length,
					ownWaitlists: ownWaitlists.length,
					foreignWaitlists: foreignWaitlists.length,
					ownPatients: ownPatients.length,
					foreignPatients: foreignPatients.length,
				};
			},
		);
		assert.deepEqual(orgBView, {
			foreignAppointments: 0,
			ownWaitlists: 1,
			foreignWaitlists: 0,
			ownPatients: 1,
			foreignPatients: 0,
		});
	});
});
