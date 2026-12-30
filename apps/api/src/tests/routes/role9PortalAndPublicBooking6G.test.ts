import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { generateUuidV7 } from "@dental/shared";
import { requireAuthTokenSecret } from "../../accessGuard.js";
import { inMemoryBlacklist } from "../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import {
	appointments,
	chairs,
	clinics,
	doctorShiftRosters,
	organizations,
	patientArchiveReasonsAndBlacklists,
	patientInvoices,
	patients,
	payments,
	sberbankTransactions,
	scheduleSlotLeases,
	scheduleTimeReservations,
	users,
} from "../../db/schema.js";
import { portalRoutes } from "../../routes/portal/index.js";
import { registerPublicBookingRoutes } from "../../routes/publicBooking/publicBookingHandlers.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "role9PortalAndPublicBooking6G";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const CHAIR_ID = fixtureUuid(NAMESPACE, 3);
const DOCTOR_ROSTER_ID = fixtureUuid(NAMESPACE, 10);
const OWNER_SOLO_ID = fixtureUuid(NAMESPACE, 11);
const HEAD_DOCTOR_ID = fixtureUuid(NAMESPACE, 12);
const FIRED_DOCTOR_ID = fixtureUuid(NAMESPACE, 13);
const ACCOUNTANT_ID = fixtureUuid(NAMESPACE, 14);
const PATIENT_ACTIVE_ID = fixtureUuid(NAMESPACE, 20);
const PATIENT_ARCHIVED_ID = fixtureUuid(NAMESPACE, 21);
const PATIENT_BLACKLISTED_ID = fixtureUuid(NAMESPACE, 22);
const PAST_APPT_ID = fixtureUuid(NAMESPACE, 30);
const RESCHEDULE_APPT_ID = fixtureUuid(NAMESPACE, 31);
const RESCHEDULE_FIRED_APPT_ID = fixtureUuid(NAMESPACE, 32);
const INVOICE_PARTIAL_ID = fixtureUuid(NAMESPACE, 40);
const INVOICE_FULLY_PAID_ID = fixtureUuid(NAMESPACE, 41);
const PAYMENT_PARTIAL_ID = fixtureUuid(NAMESPACE, 42);
const PAYMENT_FULL_ID = fixtureUuid(NAMESPACE, 43);
const PAYMENT_FAILED_ATTEMPT_ID = fixtureUuid(NAMESPACE, 44);
const PAYMENT_REFUND_PARTIAL_ID = fixtureUuid(NAMESPACE, 45);
const RESERVATION_ID = fixtureUuid(NAMESPACE, 50);

const VLADIVOSTOK_TZ = "Asia/Vladivostok"; // UTC+10

function signPortalToken(patientId: string, organizationId: string): string {
	return signToken(
		{
			sub: patientId,
			organizationId,
			kind: "portal",
		},
		requireAuthTokenSecret(),
		3600,
	);
}

describe("Role 9 (Patient Portal & Public Booking) 6G Suite — Timezone, Shift Rosters, Card Overpayment & Clinician/Blacklist Guards", () => {
	let app: FastifyInstance;
	let databaseAvailable = true;
	let activePatientToken: string;
	let archivedPatientToken: string;
	let blacklistedPatientToken: string;
	const originalEnv = { ...process.env };

	before(async () => {
		process.env.DENTE_AUTH_TOKEN_SECRET =
			process.env.DENTE_AUTH_TOKEN_SECRET || "role9-portal-booking-secret-32-chars-key!";

		activePatientToken = signPortalToken(PATIENT_ACTIVE_ID, ORG_ID);
		archivedPatientToken = signPortalToken(PATIENT_ARCHIVED_ID, ORG_ID);
		blacklistedPatientToken = signPortalToken(PATIENT_BLACKLISTED_ID, ORG_ID);

		try {
			await purgeFixtureOrganizations([ORG_ID]);
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_ID,
					name: "Стоматология Восток (Владивосток)",
					inn: "2536123456",
					clinicMode: "solo_doctor",
					clinicSchedule: {
						monday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
						tuesday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
						wednesday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
						thursday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
						friday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
						saturday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
						sunday: { isWorking: false, startsAt: "09:00", endsAt: "18:00" },
						requireSmsVerification: false,
					},
				});

				await tx.insert(clinics).values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Филиал Владивосток",
					address: "г. Владивосток, ул. Светланская, 10",
					phone: "+7 (423) 200-10-10",
					timezone: VLADIVOSTOK_TZ,
				});

				await tx.insert(chairs).values({
					id: CHAIR_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					name: "Кресло 1",
					isActive: true,
				});

				// 1. Doctor with Saturday OFF in workingHours template, but active split-shift in doctorShiftRosters
				await tx.insert(users).values([
					{
						id: DOCTOR_ROSTER_ID,
						organizationId: ORG_ID,
						fullName: "Орлов Дмитрий Сергеевич",
						role: "doctor",
						email: "orlov-r9@dente.local",
						isActive: true,
						specialties: ["Терапевт"],
						workingHours: [
							{ weekday: 1, enabled: true, start: "09:00", end: "18:00" },
							{ weekday: 2, enabled: true, start: "09:00", end: "18:00" },
							{ weekday: 3, enabled: true, start: "09:00", end: "18:00" },
							{ weekday: 4, enabled: true, start: "09:00", end: "18:00" },
							{ weekday: 5, enabled: true, start: "09:00", end: "18:00" },
							{ weekday: 6, enabled: false, start: "09:00", end: "18:00" },
							{ weekday: 0, enabled: false, start: "09:00", end: "18:00" },
						],
					},
					{
						id: OWNER_SOLO_ID,
						organizationId: ORG_ID,
						fullName: "Власов Игорь Николаевич",
						role: "owner",
						email: "owner-r9@dente.local",
						isActive: true,
						specialties: ["Имплантолог"],
						workingHours: [
							{ weekday: 1, enabled: true, start: "09:00", end: "18:00" },
							{ weekday: 2, enabled: true, start: "09:00", end: "18:00" },
							{ weekday: 3, enabled: true, start: "09:00", end: "18:00" },
							{ weekday: 4, enabled: true, start: "09:00", end: "18:00" },
							{ weekday: 5, enabled: true, start: "09:00", end: "18:00" },
						],
					},
					{
						id: HEAD_DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Белова Мария Олеговна",
						role: "head_doctor",
						email: "headdoc-r9@dente.local",
						isActive: true,
						specialties: ["Ортопед"],
					},
					{
						id: FIRED_DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Архипов Павел Викторович",
						role: "doctor",
						email: "fired-r9@dente.local",
						isActive: false,
						specialties: ["Хирург"],
					},
					{
						id: ACCOUNTANT_ID,
						organizationId: ORG_ID,
						fullName: "Счетовод Елена Ивановна",
						role: "accountant",
						email: "accountant-r9@dente.local",
						isActive: true,
					},
				]);

				// Explicit Saturday split-shift in doctor_shift_rosters for 2029-06-16 (Saturday)
				// + explicit day-off override for 2029-06-21 (Thursday, normally working in workingHours)
				await tx.insert(doctorShiftRosters).values([
					{
						id: `roster-${NAMESPACE}-sat-am`,
						organizationId: ORG_ID,
						clinicId: CLINIC_ID,
						doctorId: DOCTOR_ROSTER_ID,
						doctorName: "Орлов Дмитрий Сергеевич",
						dateIso: "2029-06-16",
						startTime: "10:00",
						endTime: "13:00",
					},
					{
						id: `roster-${NAMESPACE}-sat-pm`,
						organizationId: ORG_ID,
						clinicId: CLINIC_ID,
						doctorId: DOCTOR_ROSTER_ID,
						doctorName: "Орлов Дмитрий Сергеевич",
						dateIso: "2029-06-16",
						startTime: "15:00",
						endTime: "18:00",
					},
					{
						id: `roster-${NAMESPACE}-thu-off`,
						organizationId: ORG_ID,
						clinicId: CLINIC_ID,
						doctorId: DOCTOR_ROSTER_ID,
						doctorName: "Орлов Дмитрий Сергеевич",
						dateIso: "2029-06-21",
						startTime: "00:00",
						endTime: "00:00",
						role: "off",
					},
				]);

				await tx.insert(patients).values([
					{
						id: PATIENT_ACTIVE_ID,
						organizationId: ORG_ID,
						fullName: "Громова Татьяна Павловна",
						phone: "+79141002030",
						status: "active",
					},
					{
						id: PATIENT_ARCHIVED_ID,
						organizationId: ORG_ID,
						fullName: "Архивный Клиент Тестович",
						phone: "+79141002031",
						status: "archived",
					},
					{
						id: PATIENT_BLACKLISTED_ID,
						organizationId: ORG_ID,
						fullName: "Конфликтный Пациент Тестович",
						phone: "+79141002032",
						status: "active",
					},
				]);

				await tx.insert(patientArchiveReasonsAndBlacklists).values({
					organizationId: ORG_ID,
					patientId: PATIENT_BLACKLISTED_ID,
					patientName: "Конфликтный Пациент Тестович",
					archiveReason: "Неоднократные неявки",
					isBookingBlocked: true,
					isBlacklisted: true,
				});

				// Historical visit with fired doctor + upcoming appointments for reschedule checks
				await tx.insert(appointments).values([
					{
						id: PAST_APPT_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ACTIVE_ID,
						doctorUserId: FIRED_DOCTOR_ID,
						chairId: CHAIR_ID,
						status: "completed",
						startsAt: new Date("2025-05-10T01:00:00.000Z"),
						endsAt: new Date("2025-05-10T01:30:00.000Z"),
						reason: "Прошлый приём у уволенного врача",
					},
					{
						id: RESCHEDULE_APPT_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ACTIVE_ID,
						doctorUserId: OWNER_SOLO_ID,
						chairId: CHAIR_ID,
						status: "planned",
						startsAt: new Date("2029-06-19T02:00:00.000Z"), // 12:00 Vladivostok (Tue)
						endsAt: new Date("2029-06-19T02:30:00.000Z"),
						reason: "Плановый осмотр",
					},
					{
						id: RESCHEDULE_FIRED_APPT_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ACTIVE_ID,
						doctorUserId: FIRED_DOCTOR_ID,
						chairId: CHAIR_ID,
						status: "planned",
						startsAt: new Date("2029-06-20T02:00:00.000Z"),
						endsAt: new Date("2029-06-20T02:30:00.000Z"),
						reason: "Запись к позже уволенному врачу",
					},
				]);

				// Locked time reservation on Chair 1 for Monday 2029-06-18 11:00-12:00 Vladivostok (= 01:00Z-02:00Z)
				await tx.insert(scheduleTimeReservations).values({
					id: RESERVATION_ID,
					organizationId: ORG_ID,
					chairName: "Кресло 1",
					startTime: "2029-06-18T11:00:00",
					endTime: "2029-06-18T12:00:00",
					bookingLocked: true,
					note: "Стерилизация и кварцевание",
				});

				// Active slot lease on OWNER_SOLO_ID for Monday 2029-06-18 14:00-14:30 Vladivostok (= 04:00Z-04:30Z)
				// + EXPIRED slot lease for 15:00-15:30 Vladivostok (= 05:00Z-05:30Z) which must NOT block booking
				await tx.insert(scheduleSlotLeases).values([
					{
						organizationId: ORG_ID,
						doctorUserId: OWNER_SOLO_ID,
						chairId: CHAIR_ID,
						startsAt: new Date("2029-06-18T04:00:00.000Z"),
						endsAt: new Date("2029-06-18T04:30:00.000Z"),
						leaseToken: `lease-${NAMESPACE}-owner`,
						holderSessionId: "test-session-r9",
						expiresAt: new Date(Date.now() + 60 * 60 * 1000),
					},
					{
						organizationId: ORG_ID,
						doctorUserId: OWNER_SOLO_ID,
						chairId: CHAIR_ID,
						startsAt: new Date("2029-06-18T05:00:00.000Z"),
						endsAt: new Date("2029-06-18T05:30:00.000Z"),
						leaseToken: `lease-${NAMESPACE}-expired`,
						holderSessionId: "test-session-r9-expired",
						expiresAt: new Date(Date.now() - 60 * 1000),
					},
				]);

				// Invoices for card payment overpayment & partial balance tests
				await tx.insert(patientInvoices).values([
					{
						id: INVOICE_PARTIAL_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ACTIVE_ID,
						totalPriceKopecks: 1_000_000n, // 10 000 RUB
						status: "partially_paid",
					},
					{
						id: INVOICE_FULLY_PAID_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ACTIVE_ID,
						totalPriceKopecks: 500_000n, // 5 000 RUB
						status: "partially_paid", // intentionally stale status while payments cover 100%
					},
				]);

				// 7 000 RUB paid - 1 000 RUB refunded = 6 000 RUB net paid against INVOICE_PARTIAL_ID (+ failed 2 000 RUB attempt ignored)
				// and 5 000 RUB covering INVOICE_FULLY_PAID_ID
				await tx.insert(payments).values([
					{
						id: PAYMENT_PARTIAL_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ACTIVE_ID,
						documentId: INVOICE_PARTIAL_ID,
						invoiceId: INVOICE_PARTIAL_ID,
						amountKopecks: 700_000n, // 7 000 RUB paid
						method: "card",
						status: "paid",
						paidAt: new Date("2026-03-15T03:00:00.000Z"),
						note: "Частичная оплата терапевтического лечения",
					},
					{
						id: PAYMENT_REFUND_PARTIAL_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ACTIVE_ID,
						documentId: INVOICE_PARTIAL_ID,
						invoiceId: INVOICE_PARTIAL_ID,
						amountKopecks: 100_000n, // 1 000 RUB partial refund -> net paid = 6 000 RUB
						method: "card",
						status: "refunded",
						paidAt: new Date("2026-03-15T04:00:00.000Z"),
						note: "Частичный возврат по счёту",
					},
					{
						id: PAYMENT_FAILED_ATTEMPT_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ACTIVE_ID,
						documentId: INVOICE_PARTIAL_ID,
						invoiceId: INVOICE_PARTIAL_ID,
						amountKopecks: 200_000n, // voided attempt must NOT reduce remaining balance
						method: "card",
						status: "voided",
						paidAt: new Date("2026-03-15T05:00:00.000Z"),
						note: "Отменённая попытка оплаты картой",
					},
					{
						id: PAYMENT_FULL_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ACTIVE_ID,
						documentId: INVOICE_FULLY_PAID_ID,
						invoiceId: INVOICE_FULLY_PAID_ID,
						amountKopecks: 500_000n, // 5 000 RUB
						method: "cash",
						status: "paid",
						paidAt: new Date("2026-03-16T03:00:00.000Z"),
						note: "Полная оплата счёта",
					},
				]);
			});
		} catch (error) {
			if (!isDatabaseUnavailable(error)) throw error;
			databaseAvailable = false;
		}

		app = createTenantTestApp();
		await app.register(
			async (instance) => {
				await registerPublicBookingRoutes(instance);
			},
			{ prefix: "/api/public/booking" },
		);
		await app.register(portalRoutes, { prefix: "/api/portal" });
		await app.ready();
	});

	after(async () => {
		inMemoryBlacklist.delete(`${ORG_ID}:${PATIENT_ARCHIVED_ID}`);
		inMemoryBlacklist.delete(`${ORG_ID}:${PATIENT_BLACKLISTED_ID}`);
		if (databaseAvailable) {
			await purgeFixtureOrganizations([ORG_ID]);
		}
		if (app) {
			await app.close();
		}
		process.env = originalEnv;
	});

	it("P1-G2: GET /default-clinic and /:orgId/clinic-info return clinic IANA timezone", async () => {
		assert.ok(databaseAvailable, "Database not available");

		const defaultRes = await app.inject({
			method: "GET",
			url: `/api/public/booking/default-clinic?organizationId=${ORG_ID}`,
		});
		assert.equal(defaultRes.statusCode, 200, defaultRes.body);
		const defaultBody = defaultRes.json();
		assert.equal(defaultBody.timezone, VLADIVOSTOK_TZ);

		const infoRes = await app.inject({
			method: "GET",
			url: `/api/public/booking/${ORG_ID}/clinic-info`,
		});
		assert.equal(infoRes.statusCode, 200, infoRes.body);
		const infoBody = infoRes.json();
		assert.equal(infoBody.timezone, VLADIVOSTOK_TZ);
	});

	it("P1-G2: POST /api/public/booking/:orgId/book honors doctorShiftRosters split-shift on Saturday (200 inside roster, 409 in break/outside)", async () => {
		assert.ok(databaseAvailable, "Database not available");
		// Verify 2029-06-16 is Saturday (weekday 6, disabled in workingHours template)
		assert.equal(new Date("2029-06-16T00:00:00.000Z").getUTCDay(), 6);

		// 1. Inside morning roster shift (10:00-10:30 Vladivostok = 00:00Z-00:30Z) -> 200
		const okRes = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_ID}/book`,
			payload: {
				doctorId: DOCTOR_ROSTER_ID,
				startsAt: "2029-06-16T00:00:00.000Z",
				endsAt: "2029-06-16T00:30:00.000Z",
				patientName: "Ростова Ирина Андреевна",
				patientPhone: "+79145550101",
				comment: "Запись на субботнюю смену из ростера",
			},
		});
		assert.equal(okRes.statusCode, 200, `Expected 200 for roster shift slot, got ${okRes.statusCode}: ${okRes.body}`);
		assert.equal(okRes.json().success, true);

		// 2. Inside second split-shift window (15:30-16:00 Vladivostok = 05:30Z-06:00Z) -> 200
		const pmShiftRes = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_ID}/book`,
			payload: {
				doctorId: DOCTOR_ROSTER_ID,
				startsAt: "2029-06-16T05:30:00.000Z",
				endsAt: "2029-06-16T06:00:00.000Z",
				patientName: "Сменова Ольга Сергеевна",
				patientPhone: "+79145550104",
				comment: "Запись на вторую половину сплит-смены",
			},
		});
		assert.equal(pmShiftRes.statusCode, 200, `Expected 200 for second split-shift window, got ${pmShiftRes.statusCode}: ${pmShiftRes.body}`);

		// 3. Inside split-shift break (13:30-14:00 Vladivostok = 03:30Z-04:00Z) -> 409
		const breakRes = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_ID}/book`,
			payload: {
				doctorId: DOCTOR_ROSTER_ID,
				startsAt: "2029-06-16T03:30:00.000Z",
				endsAt: "2029-06-16T04:00:00.000Z",
				patientName: "Ростова Ирина Андреевна",
				patientPhone: "+79145550102",
			},
		});
		assert.equal(breakRes.statusCode, 409, `Expected 409 during split-shift break, got ${breakRes.statusCode}: ${breakRes.body}`);

		// 4. Outside evening roster shift (18:00-18:30 Vladivostok = 08:00Z-08:30Z) -> 409
		const outsideRes = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_ID}/book`,
			payload: {
				doctorId: DOCTOR_ROSTER_ID,
				startsAt: "2029-06-16T08:00:00.000Z",
				endsAt: "2029-06-16T08:30:00.000Z",
				patientName: "Ростова Ирина Андреевна",
				patientPhone: "+79145550103",
			},
		});
		assert.equal(outsideRes.statusCode, 409, `Expected 409 outside roster shift, got ${outsideRes.statusCode}: ${outsideRes.body}`);

		// 5. Explicit day-off roster on Thursday 2029-06-21 overrides workingHours (weekday 4 enabled) -> 409
		assert.equal(new Date("2029-06-21T00:00:00.000Z").getUTCDay(), 4);
		const dayOffRes = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_ID}/book`,
			payload: {
				doctorId: DOCTOR_ROSTER_ID,
				startsAt: "2029-06-21T00:00:00.000Z",
				endsAt: "2029-06-21T00:30:00.000Z",
				patientName: "Выходная Марина Петровна",
				patientPhone: "+79145550105",
			},
		});
		assert.equal(dayOffRes.statusCode, 409, `Expected 409 on explicit roster day-off, got ${dayOffRes.statusCode}: ${dayOffRes.body}`);
	});

	it("P0-G1: Portal POST /appointments and PATCH /reschedule block fired doctors, non-clinicians, archived/blacklisted patients, and enforce Vladivostok TZ + reservations + leases", async () => {
		assert.ok(databaseAvailable, "Database not available");
		// Verify 2029-06-18 is Monday (weekday 1)
		assert.equal(new Date("2029-06-18T00:00:00.000Z").getUTCDay(), 1);

		// 1. Fired doctor -> 404 DoctorNotFound
		const firedRes = await app.inject({
			method: "POST",
			url: "/api/portal/appointments",
			headers: { authorization: `Bearer ${activePatientToken}` },
			payload: {
				doctorId: FIRED_DOCTOR_ID,
				startsAt: "2029-06-18T00:00:00.000Z",
				endsAt: "2029-06-18T00:30:00.000Z",
			},
		});
		assert.equal(firedRes.statusCode, 404, firedRes.body);
		assert.equal(firedRes.json().error, "DoctorNotFound");

		// 2. Non-clinician (accountant) -> 404 DoctorNotFound
		const accRes = await app.inject({
			method: "POST",
			url: "/api/portal/appointments",
			headers: { authorization: `Bearer ${activePatientToken}` },
			payload: {
				doctorId: ACCOUNTANT_ID,
				startsAt: "2029-06-18T00:00:00.000Z",
				endsAt: "2029-06-18T00:30:00.000Z",
			},
		});
		assert.equal(accRes.statusCode, 404, accRes.body);
		assert.equal(accRes.json().error, "DoctorNotFound");

		// 3. Archived patient -> 403 PatientArchived
		const archivedRes = await app.inject({
			method: "POST",
			url: "/api/portal/appointments",
			headers: { authorization: `Bearer ${archivedPatientToken}` },
			payload: {
				doctorId: OWNER_SOLO_ID,
				startsAt: "2029-06-18T00:00:00.000Z",
				endsAt: "2029-06-18T00:30:00.000Z",
			},
		});
		assert.equal(archivedRes.statusCode, 403, archivedRes.body);
		assert.equal(archivedRes.json().error, "PatientArchived");

		// 4. Blacklisted patient -> 403 BookingBlocked
		const blacklistedRes = await app.inject({
			method: "POST",
			url: "/api/portal/appointments",
			headers: { authorization: `Bearer ${blacklistedPatientToken}` },
			payload: {
				doctorId: OWNER_SOLO_ID,
				startsAt: "2029-06-18T00:00:00.000Z",
				endsAt: "2029-06-18T00:30:00.000Z",
			},
		});
		assert.equal(blacklistedRes.statusCode, 403, blacklistedRes.body);
		assert.equal(blacklistedRes.json().error, "BookingBlocked");

		// 5. Vladivostok (+10) 10:00-10:30 (= 00:00Z-00:30Z, which would be 03:00 Moscow!) -> 201
		const vladMorningRes = await app.inject({
			method: "POST",
			url: "/api/portal/appointments",
			headers: {
				authorization: `Bearer ${activePatientToken}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				doctorId: OWNER_SOLO_ID,
				startsAt: "2029-06-18T00:00:00.000Z",
				endsAt: "2029-06-18T00:30:00.000Z",
				reason: "Консультация в 10:00 по Владивостоку",
			},
		});
		assert.equal(vladMorningRes.statusCode, 201, `Expected 201 for 10:00 Vladivostok, got ${vladMorningRes.statusCode}: ${vladMorningRes.body}`);

		// 6. Moscow 12:00 (= 09:00Z = 19:00 Vladivostok, after 18:00 close!) -> 409 OutsideWorkingHours
		const vladAfterCloseRes = await app.inject({
			method: "POST",
			url: "/api/portal/appointments",
			headers: { authorization: `Bearer ${activePatientToken}` },
			payload: {
				doctorId: OWNER_SOLO_ID,
				startsAt: "2029-06-18T09:00:00.000Z",
				endsAt: "2029-06-18T09:30:00.000Z",
			},
		});
		assert.equal(vladAfterCloseRes.statusCode, 409, vladAfterCloseRes.body);
		assert.equal(vladAfterCloseRes.json().error, "OutsideWorkingHours");

		// 7. Time reservation block (11:00-12:00 Vladivostok = 01:00Z-02:00Z on Chair 1) -> 409
		const reservedRes = await app.inject({
			method: "POST",
			url: "/api/portal/appointments",
			headers: { authorization: `Bearer ${activePatientToken}` },
			payload: {
				doctorId: OWNER_SOLO_ID,
				startsAt: "2029-06-18T01:00:00.000Z",
				endsAt: "2029-06-18T01:30:00.000Z",
			},
		});
		assert.equal(reservedRes.statusCode, 409, `Expected 409 on locked reservation, got ${reservedRes.statusCode}: ${reservedRes.body}`);

		// 8. Active slot lease on OWNER_SOLO_ID (14:00-14:30 Vladivostok = 04:00Z-04:30Z) -> 409 SlotConflict
		const leasedRes = await app.inject({
			method: "POST",
			url: "/api/portal/appointments",
			headers: { authorization: `Bearer ${activePatientToken}` },
			payload: {
				doctorId: OWNER_SOLO_ID,
				startsAt: "2029-06-18T04:00:00.000Z",
				endsAt: "2029-06-18T04:30:00.000Z",
			},
		});
		assert.equal(leasedRes.statusCode, 409, leasedRes.body);
		assert.equal(leasedRes.json().error, "SlotConflict");

		// 8b. EXPIRED slot lease (15:00-15:30 Vladivostok = 05:00Z-05:30Z) must NOT block booking -> 201
		const expiredLeaseRes = await app.inject({
			method: "POST",
			url: "/api/portal/appointments",
			headers: { authorization: `Bearer ${activePatientToken}` },
			payload: {
				doctorId: OWNER_SOLO_ID,
				startsAt: "2029-06-18T05:00:00.000Z",
				endsAt: "2029-06-18T05:30:00.000Z",
				reason: "Слот с истёкшим лизом должен быть доступен",
			},
		});
		assert.equal(expiredLeaseRes.statusCode, 201, `Expired lease must not block booking: ${expiredLeaseRes.body}`);

		// 9. Reschedule to a fired doctor -> 404 DoctorNotFound
		const rescheduleFiredRes = await app.inject({
			method: "PATCH",
			url: `/api/portal/appointments/${RESCHEDULE_FIRED_APPT_ID}/reschedule`,
			headers: { authorization: `Bearer ${activePatientToken}` },
			payload: {
				startsAt: "2029-06-18T05:00:00.000Z",
				endsAt: "2029-06-18T05:30:00.000Z",
			},
		});
		assert.equal(rescheduleFiredRes.statusCode, 404, rescheduleFiredRes.body);
		assert.equal(rescheduleFiredRes.json().error, "DoctorNotFound");

		// 10. Reschedule into locked time reservation (11:00-11:30 Vladivostok = 01:00Z-01:30Z) -> 409
		const rescheduleReservedRes = await app.inject({
			method: "PATCH",
			url: `/api/portal/appointments/${RESCHEDULE_APPT_ID}/reschedule`,
			headers: { authorization: `Bearer ${activePatientToken}` },
			payload: {
				startsAt: "2029-06-18T01:00:00.000Z",
				endsAt: "2029-06-18T01:30:00.000Z",
			},
		});
		assert.equal(rescheduleReservedRes.statusCode, 409, rescheduleReservedRes.body);

		// 11. Reschedule to valid Vladivostok morning slot (09:30-10:00 Vladivostok = 2029-06-17T23:30Z) -> 200
		const rescheduleOkRes = await app.inject({
			method: "PATCH",
			url: `/api/portal/appointments/${RESCHEDULE_APPT_ID}/reschedule`,
			headers: { authorization: `Bearer ${activePatientToken}` },
			payload: {
				startsAt: "2029-06-17T23:30:00.000Z", // 09:30 Monday Vladivostok!
				endsAt: "2029-06-18T00:00:00.000Z",
				reason: "Перенос на 09:30 по Владивостоку",
			},
		});
		assert.equal(rescheduleOkRes.statusCode, 200, rescheduleOkRes.body);
	});

	it("P1-G3: POST /api/portal/payments/create-card-order subtracts alreadyPaidKop, blocks overpayment (400) and fully paid invoices (409)", async () => {
		assert.ok(databaseAvailable, "Database not available");

		const prevFetch = globalThis.fetch;
		const prevAppUrl = process.env.APP_URL;
		const prevToken = process.env.SBERBANK_TERMINAL_TOKEN;
		const prevTestMode = process.env.SBERBANK_IS_TEST_MODE;
		const capturedGatewayAmounts: string[] = [];

		process.env.APP_URL = "https://clinic.dente.local";
		process.env.SBERBANK_TERMINAL_TOKEN = "synthetic-sber-test-token-r9";
		process.env.SBERBANK_IS_TEST_MODE = "true";

		globalThis.fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
			const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (urlStr.includes("register.do")) {
				const rawBody = typeof init?.body === "string" ? init.body : "";
				const params = new URLSearchParams(rawBody);
				const sentAmount = params.get("amount") ?? "";
				capturedGatewayAmounts.push(sentAmount);
				return new Response(
					JSON.stringify({
						orderId: `sber-r9-${capturedGatewayAmounts.length}`,
						formUrl: "https://3dsec.sberbank.ru/payment/merchants/synthetic/form.html",
						errorCode: "0",
					}),
					{
						status: 200,
						headers: { "content-type": "application/json" },
					},
				);
			}
			return prevFetch(input, init);
		};

		try {
			// 1. Partial invoice (10 000 RUB total, 6 000 RUB paid) without explicit amountRub -> 400_000 kopecks (4 000 RUB)
			const remainingRes = await app.inject({
				method: "POST",
				url: "/api/portal/payments/create-card-order",
				headers: {
					authorization: `Bearer ${activePatientToken}`,
					origin: "https://clinic.dente.local",
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					invoiceId: INVOICE_PARTIAL_ID,
				},
			});
			assert.equal(remainingRes.statusCode, 200, remainingRes.body);
			const remainingBody = remainingRes.json();
			assert.equal(remainingBody.amountKopecks, 400_000);
			assert.equal(remainingBody.amountRub, 4000);
			assert.deepEqual(capturedGatewayAmounts, ["400000"]);

			const [sberRow] = await withFixtureTenant(ORG_ID, async (tx) =>
				tx
					.select()
					.from(sberbankTransactions)
					.where(
						and(
							eq(sberbankTransactions.organizationId, ORG_ID),
							eq(sberbankTransactions.orderId, "sber-r9-1"),
						),
					)
					.limit(1),
			);
			assert.equal(sberRow?.amountKopecks, 400_000n);

			// 2. Explicit amountRub: 5000 (> 4000 remaining) -> 400 OverpaymentNotAllowed, gateway NOT called
			const overpayRes = await app.inject({
				method: "POST",
				url: "/api/portal/payments/create-card-order",
				headers: {
					authorization: `Bearer ${activePatientToken}`,
					origin: "https://clinic.dente.local",
				},
				payload: {
					invoiceId: INVOICE_PARTIAL_ID,
					amountRub: 5000,
				},
			});
			assert.equal(overpayRes.statusCode, 400, overpayRes.body);
			assert.equal(overpayRes.json().error, "OverpaymentNotAllowed");
			assert.equal(capturedGatewayAmounts.length, 1, "Gateway must NOT be invoked on overpayment");

			// 3. Boundary: +1 kopeck over remaining (4000.01 RUB) -> 400 OverpaymentNotAllowed
			const boundaryOverpayRes = await app.inject({
				method: "POST",
				url: "/api/portal/payments/create-card-order",
				headers: {
					authorization: `Bearer ${activePatientToken}`,
					origin: "https://clinic.dente.local",
				},
				payload: {
					invoiceId: INVOICE_PARTIAL_ID,
					amountRub: 4000.01,
				},
			});
			assert.equal(boundaryOverpayRes.statusCode, 400, boundaryOverpayRes.body);
			assert.equal(boundaryOverpayRes.json().error, "OverpaymentNotAllowed");

			// 4. Fully paid invoice (payments sum === invoice total even with partially_paid status) -> 409 InvoiceAlreadyPaid
			const fullyPaidRes = await app.inject({
				method: "POST",
				url: "/api/portal/payments/create-card-order",
				headers: {
					authorization: `Bearer ${activePatientToken}`,
					origin: "https://clinic.dente.local",
				},
				payload: {
					invoiceId: INVOICE_FULLY_PAID_ID,
				},
			});
			assert.equal(fullyPaidRes.statusCode, 409, fullyPaidRes.body);
			assert.equal(fullyPaidRes.json().error, "InvoiceAlreadyPaid");
			assert.equal(capturedGatewayAmounts.length, 1);
		} finally {
			globalThis.fetch = prevFetch;
			if (prevAppUrl === undefined) {
				delete process.env.APP_URL;
			} else {
				process.env.APP_URL = prevAppUrl;
			}
			if (prevToken === undefined) {
				delete process.env.SBERBANK_TERMINAL_TOKEN;
			} else {
				process.env.SBERBANK_TERMINAL_TOKEN = prevToken;
			}
			if (prevTestMode === undefined) {
				delete process.env.SBERBANK_IS_TEST_MODE;
			} else {
				process.env.SBERBANK_IS_TEST_MODE = prevTestMode;
			}
		}
	});

	it("P1-G4: GET /api/portal/me returns clinicInfo.timezone, includes active owner/head_doctor in doctors, preserves fired doctorName in history, and NDFL signatory uses owner", async () => {
		assert.ok(databaseAvailable, "Database not available");

		const meRes = await app.inject({
			method: "GET",
			url: "/api/portal/me",
			headers: { authorization: `Bearer ${activePatientToken}` },
		});
		assert.equal(meRes.statusCode, 200, meRes.body);
		const meBody = meRes.json();

		// 1. clinicInfo.timezone
		assert.equal(meBody.clinicInfo?.timezone, VLADIVOSTOK_TZ);

		// 2. doctors includes active doctor, solo owner, head_doctor; excludes fired doctor and accountant
		const rawDoctors: unknown = meBody.doctors;
		assert.ok(Array.isArray(rawDoctors), "doctors must be an array");
		const doctorIds = rawDoctors
			.map((d: unknown) => (d && typeof d === "object" ? Reflect.get(d, "id") : undefined))
			.filter((id): id is string => typeof id === "string");
		assert.ok(doctorIds.includes(DOCTOR_ROSTER_ID), "Active doctor must be listed");
		assert.ok(doctorIds.includes(OWNER_SOLO_ID), "Active solo owner must be listed");
		assert.ok(doctorIds.includes(HEAD_DOCTOR_ID), "Active head_doctor must be listed");
		assert.ok(!doctorIds.includes(FIRED_DOCTOR_ID), "Deactivated doctor must NOT be listed for booking");
		assert.ok(!doctorIds.includes(ACCOUNTANT_ID), "Accountant must NOT be listed for booking");

		// 3. Past visit to deactivated doctor preserves full doctorName
		const rawAppointments: unknown = meBody.appointments;
		assert.ok(Array.isArray(rawAppointments), "appointments must be an array");
		const pastAppt = rawAppointments.find(
			(a: unknown) => a && typeof a === "object" && Reflect.get(a, "id") === PAST_APPT_ID,
		);
		assert.ok(pastAppt && typeof pastAppt === "object", "Historical appointment must be present");
		assert.equal(Reflect.get(pastAppt, "doctorName"), "Архипов Павел Викторович");

		// 4. GET /api/portal/doctors also exposes active owner & head_doctor, excluding non-clinicians/inactive
		const doctorsRes = await app.inject({
			method: "GET",
			url: "/api/portal/doctors",
			headers: { authorization: `Bearer ${activePatientToken}` },
		});
		assert.equal(doctorsRes.statusCode, 200, doctorsRes.body);
		const rawPortalDoctors: unknown = doctorsRes.json().doctors;
		assert.ok(Array.isArray(rawPortalDoctors), "portal /doctors must return array");
		const portalDoctorIds = rawPortalDoctors
			.map((d: unknown) => (d && typeof d === "object" ? Reflect.get(d, "id") : undefined))
			.filter((id): id is string => typeof id === "string");
		assert.ok(portalDoctorIds.includes(OWNER_SOLO_ID));
		assert.ok(portalDoctorIds.includes(HEAD_DOCTOR_ID));
		assert.ok(!portalDoctorIds.includes(FIRED_DOCTOR_ID));
		assert.ok(!portalDoctorIds.includes(ACCOUNTANT_ID));

		// 5. NDFL tax certificate signatory fallback prioritizes active owner over doctor
		const taxRes = await app.inject({
			method: "GET",
			url: "/api/portal/tax-certificate/preview?year=2026",
			headers: { authorization: `Bearer ${activePatientToken}` },
		});
		assert.equal(taxRes.statusCode, 200, taxRes.body);
		const taxBody = taxRes.json();
		assert.equal(taxBody.certificate?.electronicSignatureAudit?.signedBy, "Власов Игорь Николаевич");
	});
});
