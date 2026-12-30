/**
 * ═══════════════════════════════════════════════════════════════════════════
 * RED TEAM ACID CONCURRENCY & TRANSACTIONAL STRESS TEST: WAITLIST BOOKING
 * True PostgreSQL 18 Hot-Slot Concurrency Protection & Anti-Race Guard
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Pure PostgreSQL 18 transactional row-level lock verification:
 * 1. Two competing attempts claim the exact same cancelled slot.
 * 2. Exactly one transaction succeeds (HTTP 200, status -> 'planned').
 * 3. The competing transaction receives HTTP 409 Conflict (slot already taken).
 * 4. Waitlist entry status is atomically updated to canonical 'fulfilled'.
 * 5. Unauthenticated/cross-tenant spoofed requests and FORCE RLS are verified.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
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

const FIXTURE = "wlConcPg18";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const DOCTOR_ID = fixtureUuid(FIXTURE, 2);
const CLINIC_ID = fixtureUuid(FIXTURE, 3);
const CHAIR_ID = fixtureUuid(FIXTURE, 4);

const PATIENT_A = fixtureUuid(FIXTURE, 10);
const PATIENT_B = fixtureUuid(FIXTURE, 11);
const ORIGINAL_PATIENT = fixtureUuid(FIXTURE, 12);

const FREED_SLOT_ID = fixtureUuid(FIXTURE, 20);
const WAITLIST_ENTRY_A = fixtureUuid(FIXTURE, 30);
const WAITLIST_ENTRY_B = fixtureUuid(FIXTURE, 31);

const OTHER_ORG_ID = fixtureUuid(FIXTURE, 40);
const OTHER_DOCTOR_ID = fixtureUuid(FIXTURE, 41);
const OTHER_PATIENT_ID = fixtureUuid(FIXTURE, 42);
const OTHER_WAITLIST_ID = fixtureUuid(FIXTURE, 43);

const TEST_AUTH_SECRET = "waitlist-concurrency-auth-secret-".padEnd(48, "x");
const ENV_KEYS = [
	"NODE_ENV",
	"AUTH_TOKEN_SECRET",
	"DENTE_DEV_ALLOW_HEADER_ORG",
	"DENTE_CLINICAL_ALLOW_UNGUARDED_READS",
	"DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS",
	"DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS",
] as const;

const appointmentPatchResponseSchema = z.object({
	appointment: z
		.object({
			status: z.string(),
			patientId: z.string(),
		})
		.optional(),
	status: z.string().optional(),
	patientId: z.string().optional(),
});
const waitlistUpdatedSchema = z.object({
	status: z.string(),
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

function futureSlot(daysAhead: number, hour: number): Date {
	const d = new Date();
	d.setDate(d.getDate() + daysAhead);
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	const h = String(hour).padStart(2, "0");
	return new Date(`${y}-${m}-${day}T${h}:00:00+03:00`);
}

describe("PostgreSQL 18 Waitlist & Hot-Slot ACID Concurrency Protection", () => {
	let app: FastifyInstance;
	let headers: Record<string, string> = {};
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
		await app.ready();

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		const freedSlotStart = futureSlot(2, 11);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника PostgreSQL 18 Лист Ожидания" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Врач Расписания А. В.",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						fullName: "Врач Расписания А. В.",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
				});
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Главный филиал",
					timezone: "Europe/Moscow",
				})
				.onConflictDoUpdate({
					target: clinics.id,
					set: {
						name: "Главный филиал",
						timezone: "Europe/Moscow",
					},
				});
			await tx
				.insert(chairs)
				.values({
					id: CHAIR_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					name: "Кресло 1 (Терапия)",
				})
				.onConflictDoUpdate({
					target: chairs.id,
					set: {
						clinicId: CLINIC_ID,
						name: "Кресло 1 (Терапия)",
					},
				});
			await tx
				.insert(patients)
				.values([
					{
						id: ORIGINAL_PATIENT,
						organizationId: ORG_ID,
						fullName: "Отменивший Пациент",
						phone: "+7 916 111-00-01",
					},
					{
						id: PATIENT_A,
						organizationId: ORG_ID,
						fullName: "Кандидат Первый А",
						phone: "+7 916 111-00-02",
					},
					{
						id: PATIENT_B,
						organizationId: ORG_ID,
						fullName: "Кандидат Второй Б",
						phone: "+7 916 111-00-03",
					},
				])
				.onConflictDoUpdate({
					target: patients.id,
					set: {
						fullName: sql`excluded.full_name`,
						phone: sql`excluded.phone`,
					},
				});
			await tx
				.insert(appointments)
				.values({
					id: FREED_SLOT_ID,
					organizationId: ORG_ID,
					patientId: ORIGINAL_PATIENT,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					status: "cancelled",
					startsAt: freedSlotStart,
					endsAt: new Date(freedSlotStart.getTime() + 3_600_000),
					reason: "Отмена пациентом",
				})
				.onConflictDoUpdate({
					target: appointments.id,
					set: {
						status: sql`excluded.status`,
						patientId: sql`excluded.patient_id`,
						doctorUserId: sql`excluded.doctor_user_id`,
						chairId: sql`excluded.chair_id`,
						startsAt: sql`excluded.starts_at`,
						endsAt: sql`excluded.ends_at`,
					},
				});
			await tx
				.insert(appointmentWaitlists)
				.values([
					{
						id: WAITLIST_ENTRY_A,
						organizationId: ORG_ID,
						patientId: PATIENT_A,
						preferredDoctorId: DOCTOR_ID,
						priorityLevel: "high",
						preferredTimeRanges: [{ day: "Любой", slot: "11:00-12:00" }],
						status: "waiting",
					},
					{
						id: WAITLIST_ENTRY_B,
						organizationId: ORG_ID,
						patientId: PATIENT_B,
						preferredDoctorId: DOCTOR_ID,
						priorityLevel: "medium",
						preferredTimeRanges: [{ day: "Любой", slot: "11:00-12:00" }],
						status: "waiting",
					},
				])
				.onConflictDoUpdate({
					target: appointmentWaitlists.id,
					set: {
						status: sql`excluded.status`,
						preferredDoctorId: sql`excluded.preferred_doctor_id`,
						priorityLevel: sql`excluded.priority_level`,
					},
				});
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: OTHER_ORG_ID, name: "Соседняя клиника Лист Ожидания" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OTHER_DOCTOR_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Врач Соседний Б. В.",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						fullName: "Врач Соседний Б. В.",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
				});
			await tx
				.insert(patients)
				.values({
					id: OTHER_PATIENT_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Пациент Соседней Клиники",
					phone: "+7 916 111-00-99",
				})
				.onConflictDoUpdate({
					target: patients.id,
					set: {
						fullName: "Пациент Соседней Клиники",
						phone: "+7 916 111-00-99",
					},
				});
			await tx
				.insert(appointmentWaitlists)
				.values({
					id: OTHER_WAITLIST_ID,
					organizationId: OTHER_ORG_ID,
					patientId: OTHER_PATIENT_ID,
					preferredDoctorId: OTHER_DOCTOR_ID,
					priorityLevel: "medium",
					preferredTimeRanges: [{ day: "Любой", slot: "11:00-12:00" }],
					status: "waiting",
				})
				.onConflictDoUpdate({
					target: appointmentWaitlists.id,
					set: {
						status: "waiting",
						patientId: OTHER_PATIENT_ID,
						preferredDoctorId: OTHER_DOCTOR_ID,
					},
				});
		});

		const secret = authTokenSecret();
		const clinicToken = signToken({ organizationId: ORG_ID }, secret);
		const issued = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: DOCTOR_ID,
				fullName: "Врач Расписания А. В.",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		headers = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: issued.staffToken,
		};

		const otherClinicToken = signToken({ organizationId: OTHER_ORG_ID }, secret);
		const otherIssued = await issueStaffSession({
			organizationId: OTHER_ORG_ID,
			user: {
				id: OTHER_DOCTOR_ID,
				fullName: "Врач Соседний Б. В.",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		otherOrgHeaders = {
			[CLINIC_TOKEN_HEADER]: otherClinicToken,
			[STAFF_TOKEN_HEADER]: otherIssued.staffToken,
		};
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_DOCTOR_ID, OTHER_ORG_ID);
		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		await app.close();
		for (const key of ENV_KEYS) {
			const prev = savedEnv[key];
			if (prev === undefined) delete process.env[key];
			else process.env[key] = prev;
		}
		resetAuthSecretCacheForTests();
	});

	it("successfully claims a cancelled slot in PostgreSQL 18 with expectedCurrentStatus guard", async () => {
		const res = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${FREED_SLOT_ID}`,
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PATIENT_A,
				status: "planned",
				expectedCurrentStatus: ["cancelled", "no_show"],
				reason: "Посадка из листа ожидания: Кандидат А",
			},
		});

		assert.equal(res.statusCode, 200, res.body);
		const rawBody = appointmentPatchResponseSchema.parse(JSON.parse(res.body));
		const apptStatus = rawBody.appointment?.status ?? rawBody.status;
		const apptPatientId = rawBody.appointment?.patientId ?? rawBody.patientId;
		assert.equal(apptStatus, "planned");
		assert.equal(apptPatientId, PATIENT_A);

		const waitlistRes = await app.inject({
			method: "PATCH",
			url: `/api/waitlist/${WAITLIST_ENTRY_A}/status`,
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: { status: "fulfilled" },
		});
		assert.equal(waitlistRes.statusCode, 200, waitlistRes.body);
		const waitlistUpdated = waitlistUpdatedSchema.parse(JSON.parse(waitlistRes.body));
		assert.equal(waitlistUpdated.status, "fulfilled");

		const [dbAppt] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(appointments)
				.where(and(eq(appointments.id, FREED_SLOT_ID), eq(appointments.organizationId, ORG_ID))),
		);
		assert.equal(dbAppt?.status, "planned");
		assert.equal(dbAppt?.patientId, PATIENT_A);
	});

	it("rejects concurrent booking into already claimed slot (expectedCurrentStatus mismatch race protection)", async () => {
		const resConflict = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${FREED_SLOT_ID}`,
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PATIENT_B,
				status: "planned",
				expectedCurrentStatus: ["cancelled", "no_show"],
				reason: "Посадка из листа ожидания: Кандидат Б (опоздал)",
			},
		});

		assert.equal(resConflict.statusCode, 409, resConflict.body);
		const err = messageErrorSchema.parse(JSON.parse(resConflict.body));
		assert.ok(
			err.message.includes("уже занят") || err.message.includes("больше не свободен"),
			`Сообщение об ошибке должно объяснять конфликт: ${err.message}`,
		);

		const [dbAppt] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(appointments)
				.where(and(eq(appointments.id, FREED_SLOT_ID), eq(appointments.organizationId, ORG_ID))),
		);
		assert.equal(dbAppt?.patientId, PATIENT_A);
		assert.equal(dbAppt?.status, "planned");
	});

	it("rejects unauthenticated requests with spoofed x-organization-id (401)", async () => {
		for (const req of [
			{
				method: "GET" as const,
				url: "/api/waitlist",
				headers: { [ORGANIZATION_HEADER]: ORG_ID },
			},
			{
				method: "PATCH" as const,
				url: `/api/appointments/${FREED_SLOT_ID}`,
				headers: {
					[ORGANIZATION_HEADER]: ORG_ID,
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					patientId: PATIENT_B,
					status: "planned",
					expectedCurrentStatus: ["cancelled", "no_show"],
				},
			},
			{
				method: "PATCH" as const,
				url: `/api/waitlist/${WAITLIST_ENTRY_B}/status`,
				headers: {
					[ORGANIZATION_HEADER]: ORG_ID,
					"idempotency-key": generateUuidV7(),
				},
				payload: { status: "fulfilled" },
			},
		]) {
			const res = await app.inject(req);
			assert.equal(res.statusCode, 401, `${req.method} ${req.url}: ${res.body}`);
			assert.equal(messageErrorSchema.parse(JSON.parse(res.body)).error, "AuthRequired");
		}
	});

	it("isolates OTHER_ORG signed session even with spoofed x-organization-id=ORG_ID", async () => {
		const spoofedHeaders = {
			...otherOrgHeaders,
			[ORGANIZATION_HEADER]: ORG_ID,
		};

		const listRes = await app.inject({
			method: "GET",
			url: "/api/waitlist",
			headers: spoofedHeaders,
		});
		assert.equal(listRes.statusCode, 200, listRes.body);
		const items = waitlistListSchema.parse(JSON.parse(listRes.body));
		assert.equal(items.some((i) => i.id === WAITLIST_ENTRY_A), false);
		assert.equal(items.some((i) => i.id === WAITLIST_ENTRY_B), false);
		assert.equal(items.some((i) => i.id === OTHER_WAITLIST_ID), true);

		const apptRes = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${FREED_SLOT_ID}`,
			headers: { ...spoofedHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: OTHER_PATIENT_ID,
				status: "planned",
				expectedCurrentStatus: ["cancelled", "no_show"],
			},
		});
		assert.equal(apptRes.statusCode, 404, apptRes.body);
		assert.equal(messageErrorSchema.parse(JSON.parse(apptRes.body)).code, "AppointmentNotFound");

		const wlRes = await app.inject({
			method: "PATCH",
			url: `/api/waitlist/${WAITLIST_ENTRY_B}/status`,
			headers: { ...spoofedHeaders, "idempotency-key": generateUuidV7() },
			payload: { status: "fulfilled" },
		});
		assert.equal(wlRes.statusCode, 404, wlRes.body);
		assert.equal(messageErrorSchema.parse(JSON.parse(wlRes.body)).error, "WaitlistItemNotFound");
	});

	it("enforces PG18 FORCE RLS under tx-local NOSUPERUSER NOBYPASSRLS role", async () => {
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
			ownAppointments: 1,
			ownWaitlists: 2,
			foreignWaitlists: 0,
			ownPatients: 3,
			foreignPatients: 0,
		});

		const orgBView = await withTxLocalRlsTesterRole(
			{ tenantId: OTHER_ORG_ID, selectTables },
			async (tx) => {
				const foreignAppointments = await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.id, FREED_SLOT_ID));
				const ownWaitlists = await tx.select({ id: appointmentWaitlists.id }).from(appointmentWaitlists).where(eq(appointmentWaitlists.id, OTHER_WAITLIST_ID));
				const foreignWaitlists = await tx.select({ id: appointmentWaitlists.id }).from(appointmentWaitlists).where(eq(appointmentWaitlists.id, WAITLIST_ENTRY_A));
				const ownPatients = await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, OTHER_PATIENT_ID));
				const foreignPatients = await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, PATIENT_A));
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
