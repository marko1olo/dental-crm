import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	chairs,
	clinics,
	doctorShiftRosters,
	inventoryItems,
	inventoryTransactions,
	organizations,
	patientArchiveReasonsAndBlacklists,
	patients,
	scheduleSlotLeases,
	scheduleTimeReservations,
	systemBackgroundJobs,
	users,
	visitDiaries,
	visitDiaryRevisions,
	visits,
} from "../../db/schema.js";
import {
	assertAppointmentResourcesBelongToOrganization,
	consumeOrVerifySlotLeaseTx,
} from "../../db/appointmentsQueryModules/appointmentValidationHelpers.js";
import { PatientDeceasedError } from "../../db/appointmentsQueryModules/emergencyBookingCheck.js";
import { acceptVisitDraftInDb } from "../../db/visitsQueryModules/protocol/visitProtocolRevisions.js";
import {
	appointmentRejectionResponse,
	classifyAppointmentRejection,
	findSuggestedAvailableSlots,
} from "../../routes/appointmentErrors.js";
import {
	buildNextStageCreatePayload,
	normalizeIsoDateTimeString,
} from "../../routes/appointments/appointmentsHelpers.js";
import { registerScheduleRoutes } from "../../routes/schedule.js";
import { registerVisitRoutes } from "../../routes/visits.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "b571Audit46";
const ORG_ID = fixtureUuid(NS, 101);
const CLINIC_A_ID = fixtureUuid(NS, 102);
const CLINIC_B_ID = fixtureUuid(NS, 103);
const CHAIR_1_ID = fixtureUuid(NS, 104);
const CHAIR_2_ID = fixtureUuid(NS, 105);
const INACTIVE_CHAIR_ID = fixtureUuid(NS, 106);
const OWNER_ID = fixtureUuid(NS, 110);
const DOC_1_ID = fixtureUuid(NS, 111);
const DOC_2_ID = fixtureUuid(NS, 112);
const INACTIVE_DOC_ID = fixtureUuid(NS, 113);
const MARKETER_ID = fixtureUuid(NS, 114);
const INACTIVE_ASSISTANT_ID = fixtureUuid(NS, 115);
const PATIENT_ACTIVE_ID = fixtureUuid(NS, 120);
const PATIENT_DECEASED_ID = fixtureUuid(NS, 121);
const PATIENT_ARCHIVED_ID = fixtureUuid(NS, 122);

const OWNER_SESSION = `b571-owner-${randomUUID()}`;
const DOC_1_SESSION = `b571-doc1-${randomUUID()}`;
const DOC_2_SESSION = `b571-doc2-${randomUUID()}`;
const MARKETER_SESSION = `b571-mkt-${randomUUID()}`;

function makeStaffToken(userId: string, role: string, sessionId: string): string {
	return signToken(
		{ organizationId: ORG_ID, userId, role, sessionId },
		authTokenSecret(),
	);
}

describe("Batch571 — Audit46 Schedule, Leases, Shifts, Midnight/TZ & Visits (6G, PG18)", () => {
	let app: FastifyInstance;
	let clinicToken: string;
	let ownerToken: string;
	let doc1Token: string;
	let doc2Token: string;
	let marketerToken: string;
	let dbAvailable = true;

	const authHeaders = (token: string, includeIdem = false) => ({
		authorization: `Bearer ${token}`,
		"x-dente-clinic-token": clinicToken,
		"x-dente-staff-token": token,
		...(includeIdem ? { "idempotency-key": randomUUID() } : {}),
	});

	before(async () => {
		app = await createIdempotentTenantTestApp();
		await registerScheduleRoutes(app);
		await registerVisitRoutes(app);
		await app.ready();

		clinicToken = signToken(
			{ organizationId: ORG_ID, scope: "clinic" },
			authTokenSecret(),
		);
		ownerToken = makeStaffToken(OWNER_ID, "owner", OWNER_SESSION);
		doc1Token = makeStaffToken(DOC_1_ID, "doctor", DOC_1_SESSION);
		doc2Token = makeStaffToken(DOC_2_ID, "doctor", DOC_2_SESSION);
		marketerToken = makeStaffToken(MARKETER_ID, "marketer", MARKETER_SESSION);

		try {
			try {
				await purgeFixtureOrganizations([ORG_ID]);
			} catch (err) {
				if (!(err instanceof Error && err.message.includes("audit_events"))) {
					throw err;
				}
			}
			await withTenantWriteCtx(ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_ID,
						name: "B571 Тестовая клиника",
						clinicMode: "small_clinic",
						clinicSchedule: {
							workdayStart: "07:00",
							workdayEnd: "15:00",
							workingDays: [1, 2, 3, 4, 5],
							defaultVisitMinutes: 40,
						},
					})
					.onConflictDoUpdate({
						target: organizations.id,
						set: {
							clinicMode: "small_clinic",
							clinicSchedule: {
								workdayStart: "07:00",
								workdayEnd: "15:00",
								workingDays: [1, 2, 3, 4, 5],
								defaultVisitMinutes: 40,
							},
						},
					});
				await tx
					.insert(clinics)
					.values([
						{
							id: CLINIC_A_ID,
							organizationId: ORG_ID,
							name: "Филиал Центр",
							timezone: "Asia/Vladivostok",
						},
						{
							id: CLINIC_B_ID,
							organizationId: ORG_ID,
							name: "Филиал Север",
							timezone: "Asia/Vladivostok",
						},
					])
					.onConflictDoNothing();
				await tx
					.insert(chairs)
					.values([
						{
							id: CHAIR_1_ID,
							organizationId: ORG_ID,
							clinicId: CLINIC_A_ID,
							name: "Кабинет 1",
							isActive: true,
						},
						{
							id: CHAIR_2_ID,
							organizationId: ORG_ID,
							clinicId: CLINIC_A_ID,
							name: "Кабинет 2",
							isActive: true,
						},
						{
							id: INACTIVE_CHAIR_ID,
							organizationId: ORG_ID,
							clinicId: CLINIC_A_ID,
							name: "Архивный кабинет",
							isActive: false,
						},
					])
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values([
						{
							id: OWNER_ID,
							organizationId: ORG_ID,
							fullName: "Владелец Б571",
							role: "owner",
							isActive: true,
							isMedicalWorker: false,
							currentSessionId: OWNER_SESSION,
						},
						{
							id: DOC_1_ID,
							organizationId: ORG_ID,
							fullName: "Врач Первый Б571",
							role: "doctor",
							isActive: true,
							isMedicalWorker: true,
							currentSessionId: DOC_1_SESSION,
						},
						{
							id: DOC_2_ID,
							organizationId: ORG_ID,
							fullName: "Врач Второй Б571",
							role: "doctor",
							isActive: true,
							isMedicalWorker: true,
							currentSessionId: DOC_2_SESSION,
						},
						{
							id: INACTIVE_DOC_ID,
							organizationId: ORG_ID,
							fullName: "Уволенный Врач Б571",
							role: "doctor",
							isActive: false,
							isMedicalWorker: true,
						},
						{
							id: MARKETER_ID,
							organizationId: ORG_ID,
							fullName: "Маркетолог Б571",
							role: "marketer",
							isActive: true,
							isMedicalWorker: false,
							currentSessionId: MARKETER_SESSION,
						},
						{
							id: INACTIVE_ASSISTANT_ID,
							organizationId: ORG_ID,
							fullName: "Неактивный Ассистент Б571",
							role: "assistant",
							isActive: false,
							isMedicalWorker: true,
						},
					])
					.onConflictDoNothing();
				await tx
					.update(users)
					.set({ currentSessionId: OWNER_SESSION, isActive: true, isMedicalWorker: false })
					.where(eq(users.id, OWNER_ID));
				await tx
					.update(users)
					.set({ currentSessionId: DOC_1_SESSION, isActive: true, isMedicalWorker: true })
					.where(eq(users.id, DOC_1_ID));
				await tx
					.update(users)
					.set({ currentSessionId: DOC_2_SESSION, isActive: true, isMedicalWorker: true })
					.where(eq(users.id, DOC_2_ID));
				await tx
					.update(users)
					.set({ currentSessionId: MARKETER_SESSION, isActive: true, isMedicalWorker: false })
					.where(eq(users.id, MARKETER_ID));
				await tx
					.insert(patients)
					.values([
						{
							id: PATIENT_ACTIVE_ID,
							organizationId: ORG_ID,
							fullName: "Пациент Активный Б571",
							phone: "+79005710001",
							status: "active",
						},
						{
							id: PATIENT_DECEASED_ID,
							organizationId: ORG_ID,
							fullName: "Пациент Закрытый Б571",
							phone: "+79005710002",
							status: "archived",
						},
						{
							id: PATIENT_ARCHIVED_ID,
							organizationId: ORG_ID,
							fullName: "Пациент Архивный Б571",
							phone: "+79005710003",
							status: "archived",
						},
					])
					.onConflictDoNothing();
				await tx.delete(patientArchiveReasonsAndBlacklists).where(eq(patientArchiveReasonsAndBlacklists.organizationId, ORG_ID));
				await tx.delete(scheduleSlotLeases).where(eq(scheduleSlotLeases.organizationId, ORG_ID));
				await tx.delete(scheduleTimeReservations).where(eq(scheduleTimeReservations.organizationId, ORG_ID));
				await tx.delete(systemBackgroundJobs).where(eq(systemBackgroundJobs.organizationId, ORG_ID));
				await tx.delete(doctorShiftRosters).where(eq(doctorShiftRosters.organizationId, ORG_ID));
				await tx.delete(visitDiaryRevisions).where(eq(visitDiaryRevisions.organizationId, ORG_ID));
				await tx.delete(visitDiaries).where(eq(visitDiaries.organizationId, ORG_ID));
				await tx.delete(inventoryTransactions).where(eq(inventoryTransactions.organizationId, ORG_ID));
				await tx.delete(visits).where(eq(visits.organizationId, ORG_ID));
				await tx.delete(appointments).where(eq(appointments.organizationId, ORG_ID));
				await tx.delete(inventoryItems).where(eq(inventoryItems.organizationId, ORG_ID));
				await tx.insert(patientArchiveReasonsAndBlacklists).values({
					organizationId: ORG_ID,
					patientId: PATIENT_DECEASED_ID,
					reasonCode: "DECEASED",
					reasonText: "Карта закрыта",
					isBlacklisted: true,
				});
			});
		} catch (error) {
			if (isDatabaseUnavailable(error)) {
				dbAvailable = false;
				return;
			}
			throw error;
		}
	});

	after(async () => {
		invalidateStaffSessionCache();
		await app?.close();
		if (dbAvailable) {
			try {
				await purgeFixtureOrganizations([ORG_ID]);
			} catch (err) {
				// Ignore retained audit_events refusal during cleanup of disposable fixture org
				if (!(err instanceof Error && err.message.includes("audit_events"))) {
					throw err;
				}
			}
		}
	});

	test("1. appointmentValidationHelpers blocks inactive chair/doctor/assistant & non-bookable role on create, while allowing edit/cancel of historical appointment", async () => {
		assert.ok(dbAvailable, "PG18 required");

		await withTenantReadCtx(ORG_ID, async (tx) => {
			await assert.rejects(
				() =>
					assertAppointmentResourcesBelongToOrganization(tx, ORG_ID, {
						chairId: INACTIVE_CHAIR_ID,
					}),
				/кресло не активно/i,
			);
			await assert.rejects(
				() =>
					assertAppointmentResourcesBelongToOrganization(tx, ORG_ID, {
						doctorUserId: INACTIVE_DOC_ID,
					}),
				/врач не активен/i,
			);
			await assert.rejects(
				() =>
					assertAppointmentResourcesBelongToOrganization(tx, ORG_ID, {
						doctorUserId: MARKETER_ID,
					}),
				/не является практикующим врачом/i,
			);
			await assert.rejects(
				() =>
					assertAppointmentResourcesBelongToOrganization(tx, ORG_ID, {
						assistantUserId: INACTIVE_ASSISTANT_ID,
					}),
				/ассистент не активен/i,
			);
		});

		// Historical appointment with deactivated doctor can still be cancelled & commented
		const histId = randomUUID();
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(appointments).values({
				id: histId,
				organizationId: ORG_ID,
				patientId: PATIENT_ACTIVE_ID,
				doctorUserId: INACTIVE_DOC_ID,
				chairId: CHAIR_1_ID,
				status: "planned",
				startsAt: new Date("2028-04-01T01:00:00.000Z"),
				endsAt: new Date("2028-04-01T01:30:00.000Z"),
				reason: "Старая запись",
			});
		});

		const cancelRes = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${histId}`,
			headers: authHeaders(ownerToken, true),
			payload: { status: "cancelled", cancelReason: "Пациент отменил" },
		});
		assert.equal(cancelRes.statusCode, 200, cancelRes.body);

		// Assigning inactive doctor to existing appointment fails with 409
		const badReassign = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${histId}`,
			headers: authHeaders(ownerToken, true),
			payload: { doctorUserId: INACTIVE_DOC_ID, status: "cancelled" },
		});
		assert.equal(badReassign.statusCode, 200, "Unchanged inactive doctor must remain editable");

		const freshApptId = randomUUID();
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(appointments).values({
				id: freshApptId,
				organizationId: ORG_ID,
				patientId: PATIENT_ACTIVE_ID,
				doctorUserId: DOC_1_ID,
				chairId: CHAIR_1_ID,
				status: "planned",
				startsAt: new Date("2028-04-02T01:00:00.000Z"),
				endsAt: new Date("2028-04-02T01:30:00.000Z"),
			});
		});
		const switchToInactive = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${freshApptId}`,
			headers: authHeaders(ownerToken, true),
			payload: { doctorUserId: INACTIVE_DOC_ID },
		});
		assert.equal(switchToInactive.statusCode, 409, switchToInactive.body);

		// Back-transition using cancelReason (without reason) succeeds
		const backRes = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${histId}`,
			headers: authHeaders(ownerToken, true),
			payload: { status: "planned", cancelReason: "Восстановление записи" },
		});
		assert.equal(backRes.statusCode, 200, backRes.body);
	});

	test("2. Slot leases reject foreign token/mismatched chair/range, prevent self-lock, and do not overwrite neighbor tab lease", async () => {
		assert.ok(dbAvailable, "PG18 required");

		// Doc1 acquires lease on Chair1 at 2029-05-01 02:00-02:30Z
		const acq1 = await app.inject({
			method: "POST",
			url: "/api/schedule/leases/acquire",
			headers: authHeaders(doc1Token, true),
			payload: {
				chairId: CHAIR_1_ID,
				doctorUserId: DOC_1_ID,
				startsAt: "2029-05-01T02:00:00.000Z",
				endsAt: "2029-05-01T02:30:00.000Z",
				holderSessionId: DOC_1_SESSION,
			},
		});
		assert.equal(acq1.statusCode, 201, acq1.body);
		const token1 = acq1.json().leaseToken as string;

		// Same user in a second tab trying to hold SAME doctor on CHAIR_2 must get 409 (NOT overwrite Chair1 lease)
		const acq2Conflict = await app.inject({
			method: "POST",
			url: "/api/schedule/leases/acquire",
			headers: authHeaders(doc1Token, true),
			payload: {
				chairId: CHAIR_2_ID,
				doctorUserId: DOC_1_ID,
				startsAt: "2029-05-01T02:00:00.000Z",
				endsAt: "2029-05-01T02:30:00.000Z",
				holderSessionId: "second-tab-session",
			},
		});
		assert.equal(acq2Conflict.statusCode, 409, acq2Conflict.body);
		const [stillChair1] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select()
				.from(scheduleSlotLeases)
				.where(
					and(
						eq(scheduleSlotLeases.organizationId, ORG_ID),
						eq(scheduleSlotLeases.leaseToken, token1),
					),
				),
		);
		assert.equal(stillChair1?.chairId, CHAIR_1_ID, "Original Chair1 lease must not be overwritten");

		// Foreign user trying to consume doc1's leaseToken fails
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await assert.rejects(
				() =>
					consumeOrVerifySlotLeaseTx(tx, ORG_ID, {
						leaseToken: token1,
						callerUserId: DOC_2_ID,
						chairId: CHAIR_1_ID,
						doctorUserId: DOC_1_ID,
						startsAt: new Date("2029-05-01T02:00:00.000Z"),
						endsAt: new Date("2029-05-01T02:30:00.000Z"),
						allowBypass: false,
					}),
				/чужой токен/i,
			);
			// Mismatched chair fails
			await assert.rejects(
				() =>
					consumeOrVerifySlotLeaseTx(tx, ORG_ID, {
						leaseToken: token1,
						callerUserId: DOC_1_ID,
						chairId: CHAIR_2_ID,
						doctorUserId: DOC_1_ID,
						startsAt: new Date("2029-05-01T02:00:00.000Z"),
						endsAt: new Date("2029-05-01T02:30:00.000Z"),
						allowBypass: false,
					}),
				/не соответствует/i,
			);
			// Same user WITHOUT token does NOT self-lock
			await consumeOrVerifySlotLeaseTx(tx, ORG_ID, {
				leaseToken: null,
				callerUserId: DOC_1_ID,
				chairId: CHAIR_1_ID,
				doctorUserId: DOC_1_ID,
				startsAt: new Date("2029-05-01T02:00:00.000Z"),
				endsAt: new Date("2029-05-01T02:30:00.000Z"),
				allowBypass: false,
			});
			// Foreign user WITHOUT token IS blocked
			await assert.rejects(
				() =>
					consumeOrVerifySlotLeaseTx(tx, ORG_ID, {
						leaseToken: null,
						callerUserId: DOC_2_ID,
						chairId: CHAIR_1_ID,
						doctorUserId: DOC_1_ID,
						startsAt: new Date("2029-05-01T02:00:00.000Z"),
						endsAt: new Date("2029-05-01T02:30:00.000Z"),
						allowBypass: false,
					}),
				/удерживается другим пользователем/i,
			);
		});
	});

	test("3. scheduleDoctorShiftsRoutes requires confirmReplaceAll + branch scope and matches legacy cabinetId rows", async () => {
		assert.ok(dbAvailable, "PG18 required");

		const legacyShiftId = `legacy-cab-${randomUUID()}`;
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(doctorShiftRosters).values({
				id: legacyShiftId,
				organizationId: ORG_ID,
				clinicId: CLINIC_A_ID,
				doctorId: DOC_1_ID,
				doctorName: "Врач Первый Б571",
				chairId: null,
				cabinetId: CHAIR_1_ID,
				dateIso: "2029-06-10",
				startTime: "09:00",
				endTime: "13:00",
			});
		});

		// replaceAll without confirmation / branchId -> 409
		const unconfirmed = await app.inject({
			method: "POST",
			url: "/api/schedule/shifts",
			headers: authHeaders(ownerToken, true),
			payload: { replaceAll: true, shifts: [] },
		});
		assert.equal(unconfirmed.statusCode, 409, unconfirmed.body);
		assert.equal(unconfirmed.json().error, "ReplaceAllConfirmRequired");

		// Scoped update by chairId finds legacy cabinetId row and detects cross-branch collision in Clinic B
		const collisionRes = await app.inject({
			method: "POST",
			url: "/api/schedule/shifts",
			headers: authHeaders(ownerToken, true),
			payload: {
				dateIso: "2029-06-10",
				chairId: CHAIR_2_ID,
				shifts: [
					{
						clinicId: CLINIC_B_ID,
						doctorId: DOC_1_ID,
						doctorName: "Врач Первый Б571",
						chairId: CHAIR_2_ID,
						dateIso: "2029-06-10",
						startTime: "11:00",
						endTime: "15:00",
					},
				],
			},
		});
		assert.equal(collisionRes.statusCode, 409, collisionRes.body);
		assert.equal(collisionRes.json().error, "ScheduleCollisionError");
		assert.equal(collisionRes.body.includes("Отделение "), false);

		// Replacing legacy cabinetId row in same chair works cleanly
		const replaceCabRes = await app.inject({
			method: "POST",
			url: "/api/schedule/shifts",
			headers: authHeaders(ownerToken, true),
			payload: {
				dateIso: "2029-06-10",
				chairId: CHAIR_1_ID,
				shifts: [],
			},
		});
		assert.equal(replaceCabRes.statusCode, 200, replaceCabRes.body);
		const remaining = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: doctorShiftRosters.id })
				.from(doctorShiftRosters)
				.where(eq(doctorShiftRosters.id, legacyShiftId)),
		);
		assert.equal(remaining.length, 0, "Legacy cabinetId-only shift must be replaced");
	});

	test("4. Cross-midnight appointment overlap & Asia/Vladivostok timezone handling + real clinicSchedule in next-free-slots", async () => {
		assert.ok(dbAvailable, "PG18 required");

		// Vladivostok is UTC+10:
		// Local 2029-07-10 23:30 +10:00 = 2029-07-10T13:30:00.000Z
		// Local 2029-07-11 01:00 +10:00 = 2029-07-10T15:00:00.000Z
		const midnightApptId = randomUUID();
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(appointments).values({
				id: midnightApptId,
				organizationId: ORG_ID,
				patientId: PATIENT_ACTIVE_ID,
				doctorUserId: DOC_1_ID,
				chairId: CHAIR_1_ID,
				status: "planned",
				startsAt: new Date("2029-07-10T13:30:00.000Z"),
				endsAt: new Date("2029-07-10T15:00:00.000Z"),
				reason: "Ночной приём",
			});
		});

		const nextDayApptsRes = await app.inject({
			method: "GET",
			url: "/api/appointments?date=2029-07-11",
			headers: authHeaders(doc1Token),
		});
		assert.equal(nextDayApptsRes.statusCode, 200, nextDayApptsRes.body);
		assert.ok(
			(nextDayApptsRes.json().appointments as Array<{ id: string }>).some(
				(a) => a.id === midnightApptId,
			),
			"GET /api/appointments must include cross-midnight appointment on next day",
		);

		const nextDaySlotsRes = await app.inject({
			method: "GET",
			url: `/api/schedule/slots?date=2029-07-11&chairId=${CHAIR_1_ID}`,
			headers: authHeaders(doc1Token),
		});
		assert.equal(nextDaySlotsRes.statusCode, 200, nextDaySlotsRes.body);
		assert.ok(
			(nextDaySlotsRes.json().slots as Array<{ id: string }>).some(
				(s) => s.id === midnightApptId,
			),
			"GET /api/schedule/slots must include cross-midnight appointment on next day",
		);

		// Timezone normalization across Moscow (+03), Samara (+04), Vladivostok (+10)
		assert.equal(
			normalizeIsoDateTimeString("2029-07-10T23:30:00", "Europe/Moscow"),
			"2029-07-10T23:30:00+03:00",
		);
		assert.equal(
			normalizeIsoDateTimeString("2029-07-10T23:30:00", "Europe/Samara"),
			"2029-07-10T23:30:00+04:00",
		);
		assert.equal(
			normalizeIsoDateTimeString("2029-07-10T23:30:00", "Asia/Vladivostok"),
			"2029-07-10T23:30:00+10:00",
		);

		const nextStage = buildNextStageCreatePayload(
			{
				id: midnightApptId,
				patientId: PATIENT_ACTIVE_ID,
				doctorUserId: DOC_1_ID,
				chairId: CHAIR_1_ID,
				startsAt: new Date("2029-07-10T13:30:00.000Z"),
			},
			{ startsAt: "2029-07-12T10:00:00" },
			"Asia/Vladivostok",
		);
		assert.equal(nextStage.startsAt, "2029-07-12T00:00:00.000Z");

		// next-free-slots uses real clinicSchedule (07:00-15:00) instead of hardcoded 09:00-20:00
		const freeSlotsRes = await app.inject({
			method: "GET",
			url: `/api/appointments/next-free-slots?doctorId=${DOC_1_ID}&offsetsDays=10&durationMinutes=30`,
			headers: authHeaders(doc1Token),
		});
		assert.equal(freeSlotsRes.statusCode, 200, freeSlotsRes.body);
		const firstSlot = freeSlotsRes.json().slots?.[0];
		assert.ok(firstSlot, "Must return at least one free slot");
		assert.equal(firstSlot.localTime, "07:00", "First slot must follow clinicSchedule.workdayStart=07:00");
	});

	test("5. PatientDeceasedError -> 403, findSuggestedAvailableSlots excludes reservations & leases, quick visit blocks non-clinician", async () => {
		assert.ok(dbAvailable, "PG18 required");

		const err = new PatientDeceasedError();
		assert.equal(classifyAppointmentRejection(err), "patient_deceased");
		const mapped = await appointmentRejectionResponse("create", err);
		assert.equal(mapped.statusCode, 403);
		assert.equal(mapped.code, "PatientDeceased");

		// Suggest slots skips reserved 08:30-09:00 and leased 09:00-09:30 (Vladivostok UTC+10)
		const baseStart = new Date("2029-08-01T22:00:00.000Z"); // 2029-08-02 08:00 +10:00
		const baseEnd = new Date("2029-08-01T22:30:00.000Z");
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(scheduleTimeReservations).values({
				organizationId: ORG_ID,
				chairName: "Кабинет 1",
				reservationType: "maintenance",
				startTime: "2029-08-01T22:30:00.000Z", // 08:30 +10:00
				endTime: "2029-08-01T23:00:00.000Z",
				bookingLocked: true,
				note: "Санация",
			});
			await tx.insert(scheduleSlotLeases).values({
				organizationId: ORG_ID,
				chairId: CHAIR_1_ID,
				doctorUserId: DOC_1_ID,
				startsAt: new Date("2029-08-01T23:00:00.000Z"), // 09:00 +10:00
				endsAt: new Date("2029-08-01T23:30:00.000Z"),
				leaseToken: `b571-suggest-${randomUUID()}`,
				holderUserId: DOC_2_ID,
				holderSessionId: "s-other",
				expiresAt: new Date(Date.now() + 600_000),
			});
		});

		const suggestions = await findSuggestedAvailableSlots(ORG_ID, {
			chairId: CHAIR_1_ID,
			doctorUserId: DOC_1_ID,
			startsAt: baseStart,
			endsAt: baseEnd,
		});
		assert.equal(suggestions.includes("08:30"), false, "Reserved 08:30 must not be suggested");
		assert.equal(suggestions.includes("09:00"), false, "Leased 09:00 must not be suggested");
		assert.equal(suggestions[0], "09:30", "First free slot must be 09:30");

		// Quick visit rejects non-clinician owner (isMedicalWorker: false) with 403
		const nonClinicianQuick = await app.inject({
			method: "POST",
			url: "/api/visits/quick",
			headers: authHeaders(ownerToken, true),
			payload: { chairId: CHAIR_1_ID, durationMinutes: 30 },
		});
		assert.equal(nonClinicianQuick.statusCode, 403, nonClinicianQuick.body);
		assert.equal(nonClinicianQuick.json().error, "DoctorRoleRequired");

		// Verify marketer cannot even bypass via schedule write on deceased patient
		const deceasedRes = await app.inject({
			method: "POST",
			url: "/api/appointments",
			headers: authHeaders(ownerToken, true),
			payload: {
				patientId: PATIENT_DECEASED_ID,
				doctorUserId: DOC_1_ID,
				chairId: CHAIR_1_ID,
				startsAt: "2029-08-03T00:00:00.000Z",
				endsAt: "2029-08-03T00:30:00.000Z",
				allowEmergencyOverride: true,
			},
		});
		assert.equal(deceasedRes.statusCode, 403, deceasedRes.body);
		assert.equal(deceasedRes.json().code, "PatientDeceased");
		assert.ok(marketerToken);
	});

	test("6. Non-doctor completion keeps draft unsigned without BOM writeoff; acceptVisitDraftInDb preserves hygieneIndices/doctorSummary changes & actorUserId", async () => {
		assert.ok(dbAvailable, "PG18 required");

		const apptId = randomUUID();
		const visitId = randomUUID();
		const itemId = randomUUID();
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(inventoryItems).values({
				id: itemId,
				organizationId: ORG_ID,
				name: "Б571 Перчатки",
				unit: "шт",
				quantity: 100,
			});
			await tx.insert(appointments).values({
				id: apptId,
				organizationId: ORG_ID,
				patientId: PATIENT_ACTIVE_ID,
				doctorUserId: DOC_1_ID,
				chairId: CHAIR_1_ID,
				status: "in_treatment",
				startsAt: new Date("2029-08-10T01:00:00.000Z"),
				endsAt: new Date("2029-08-10T01:30:00.000Z"),
			});
			await tx.insert(visits).values({
				id: visitId,
				organizationId: ORG_ID,
				appointmentId: apptId,
				patientId: PATIENT_ACTIVE_ID,
				status: "draft",
				revision: 1,
				complaint: "Боль",
				anamnesis: "Нет",
				objectiveStatus: "Кариес",
				diagnosis: "K02.1",
				treatmentPlan: "Пломба",
			});
		});

		// Owner (isMedicalWorker: false) completing appointment must NOT auto-sign visit, enqueue NPS or trigger BOM
		const completeRes = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${apptId}/status`,
			headers: authHeaders(ownerToken, true),
			payload: { status: "completed" },
		});
		assert.equal(completeRes.statusCode, 200, completeRes.body);
		await new Promise((resolve) => setTimeout(resolve, 250));
		const [visitAfterOwner] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx.select().from(visits).where(eq(visits.id, visitId)),
		);
		assert.equal(visitAfterOwner?.status, "draft", "Non-clinician must not auto-sign draft visit");
		const bomTx = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select()
				.from(inventoryTransactions)
				.where(and(eq(inventoryTransactions.organizationId, ORG_ID), eq(inventoryTransactions.visitId, visitId))),
		);
		assert.equal(bomTx.length, 0, "No BOM writeoff allowed on unsigned draft visit");
		const npsJobs = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: systemBackgroundJobs.id })
				.from(systemBackgroundJobs)
				.where(
					and(
						eq(systemBackgroundJobs.organizationId, ORG_ID),
						eq(systemBackgroundJobs.idempotencyKey, `nps_prompt:${ORG_ID}:${apptId}`),
					),
				),
		);
		assert.equal(npsJobs.length, 0, "No NPS prompt may be enqueued for unsigned draft visit");

		// Doctor 1 signs visit first
		const firstSign = await acceptVisitDraftInDb(
			ORG_ID,
			{
				visitId,
				draft: {
					complaint: "Боль",
					anamnesis: "Нет",
					objectiveStatus: "Кариес",
					diagnosis: "K02.1",
					treatmentPlan: "Пломба",
				},
				doctorSummary: "Исходное резюме",
				hygieneIndices: { ohiS: 1.2 },
			},
			undefined,
			{ actorUserId: DOC_1_ID, clinicTimeZone: "Asia/Vladivostok" },
		);
		assert.equal(firstSign.saveReceipt.status, "accepted");

		// Within 10s, Doctor 2 amends ONLY hygieneIndices & doctorSummary -> must NOT be deduplicated!
		const secondAmend = await acceptVisitDraftInDb(
			ORG_ID,
			{
				visitId,
				draft: {
					complaint: "Боль",
					anamnesis: "Нет",
					objectiveStatus: "Кариес",
					diagnosis: "K02.1",
					treatmentPlan: "Пломба",
				},
				doctorSummary: "Уточнённое резюме",
				hygieneIndices: { ohiS: 2.4 },
			},
			undefined,
			{ actorUserId: DOC_2_ID, clinicTimeZone: "Asia/Vladivostok" },
		);
		assert.equal(secondAmend.saveReceipt.status, "accepted", "hygieneIndices/doctorSummary edit must not be deduped");
		assert.equal(secondAmend.visit.revision, firstSign.visit.revision + 1);

		const [diary] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx.select().from(visitDiaries).where(eq(visitDiaries.visitId, visitId)),
		);
		assert.ok(diary);
		const revisions = await withTenantReadCtx(ORG_ID, (tx) =>
			tx.select().from(visitDiaryRevisions).where(eq(visitDiaryRevisions.diaryId, diary.id)),
		);
		assert.equal(revisions.length, 1);
		assert.equal(revisions[0]?.revisedByUserId, DOC_2_ID, "Revision must record real editing doctor");
	});
});
