/**
 * bookingRaceLounge152FzAndReminderDedup6G.test.ts
 *
 * 6Г PG18 Integration Suite for 08X Radar Zones #14 & #18:
 * 1. Online booking slot race (Promise.all on 2 concurrent requests — exact & partial overlap):
 *    exactly 1 success (200), 1 conflict (409 SlotConflict + nearestAlternativeSlots), 1 DB row.
 *    Idempotency replay must not duplicate CRM leads.
 * 2. Patient portal cancel/reschedule:
 *    - BOLA: patient B cannot cancel/reschedule patient A's appointment (404)
 *    - Terminal / in-progress / past statuses -> strict 409 Conflict
 *    - Cutoff window in clinicTimezone (Asia/Vladivostok UTC+10) -> 409 CancellationCutoffExceeded
 *    - Valid cancel -> 200 + invalidates queued reminders in communication_outbox
 * 3. Lounge TV 152-FZ server masking (`GET /api/dashboard/lounge-queue`):
 *    - Full name, phone, DOB, MKB-10 diagnosis, visit reason/comment & patientId NEVER appear in JSON
 *    - Only masked initials (`К*** А. С.`), compact doctor name, and clinicTimezone local time
 * 4. Reminder daemon deduplication & ephemeral retention:
 *    - Concurrent `Promise.all([scheduleAppointmentReminders, scheduleAppointmentReminders])` -> 1 outbox row
 *    - Concurrent `Promise.all([dispatchDueMessages(w1), dispatchDueMessages(w2)])` -> 1 SMS HTTP call
 *    - Appointment reschedule -> new startsAt generates new dedupeKey so reminder is sent for new time
 *    - `runEphemeralRecordsRetentionBatch` prunes expired OTP/revoked tokens/leases/sessions while keeping fresh rows
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
	generateUuidV7,
	maskLoungePatientName,
} from "@dental/shared";
import {
	formatInClinicTz,
	getClinicDayBoundsUtc,
	getClinicTodayYmd,
} from "@dental/shared/time/clinicTime";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { requireAuthTokenSecret } from "../accessGuard.js";
import {
	appointments,
	chairs,
	clinics,
	communicationOutbox,
	communicationSettings,
	communicationTemplates,
	crmLeads,
	organizations,
	patients,
	portalOtpCodes,
	portalRevokedTokens,
	scheduleSlotLeases,
	staffSessions,
	users,
} from "../db/schema.js";
import { registerDashboardRoutes } from "../routes/dashboard.js";
import { portalRoutes } from "../routes/portal/index.js";
import { registerPublicBookingRoutes } from "../routes/publicBooking/publicBookingHandlers.js";
import { resetRateLimitsForTesting } from "../routes/publicBooking/smsVerificationAndSpamGate.js";
import {
	buildAppointmentReminderDedupeKey,
	scheduleAppointmentReminders,
} from "../services/communications/appointmentReminders.js";
import { dispatchDueMessages } from "../services/communications/dispatcher.js";
import { runEphemeralRecordsRetentionBatch } from "../services/daemons/ephemeralRecordsRetentionService.js";
import { hashCredential, signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NS = "bookingRaceLounge152FzAndReminderDedup6G";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const CHAIR_ID = fixtureUuid(NS, 3);
const DOCTOR_ID = fixtureUuid(NS, 10);
const ADMIN_ID = fixtureUuid(NS, 11);
const PATIENT_A_ID = fixtureUuid(NS, 20);
const PATIENT_B_ID = fixtureUuid(NS, 21);
const LOUNGE_PATIENT_ID = fixtureUuid(NS, 22);
const APPT_COMPLETED_ID = fixtureUuid(NS, 30);
const APPT_CANCELLED_ID = fixtureUuid(NS, 31);
const APPT_IN_TREATMENT_ID = fixtureUuid(NS, 32);
const APPT_PAST_ID = fixtureUuid(NS, 33);
const APPT_CUTOFF_SOON_ID = fixtureUuid(NS, 34);
const APPT_CANCEL_OK_ID = fixtureUuid(NS, 35);
const APPT_LOUNGE_TODAY_ID = fixtureUuid(NS, 36);
const APPT_REMINDER_ID = fixtureUuid(NS, 37);
const TEMPLATE_REMINDER_ID = fixtureUuid(NS, 40);

const VLADIVOSTOK_TZ = "Asia/Vladivostok"; // UTC+10

function signPortalToken(patientId: string, organizationId: string): string {
	return signToken(
		{ sub: patientId, organizationId, kind: "portal" },
		requireAuthTokenSecret(),
		3600,
	);
}

function signStaffHeaders(organizationId: string, userId: string): Record<string, string> {
	const secret = requireAuthTokenSecret();
	const clinicToken = signToken({ organizationId }, secret, 3600);
	const staffToken = signToken(
		{
			organizationId,
			userId,
			role: "administrator",
			fullName: "Смирнова Елена Олеговна",
		},
		secret,
		3600,
	);
	return {
		authorization: `Bearer ${staffToken}`,
		"x-dente-clinic-token": clinicToken,
		"x-dente-staff-token": staffToken,
	};
}

describe("08X Z14+Z18 6G Suite — Online Booking Race, Portal Guards, Lounge 152-FZ & Reminder Dedup (PG18)", () => {
	let app: FastifyInstance;
	let patientAToken: string;
	let patientBToken: string;
	let staffHeaders: Record<string, string>;
	const originalEnv = { ...process.env };
	const now = new Date();
	const reminderApptStart = new Date(now.getTime() + 24 * 60 * 60_000);
	const todayVladYmd = getClinicTodayYmd(VLADIVOSTOK_TZ, now);
	const todayVladBounds = getClinicDayBoundsUtc(todayVladYmd, VLADIVOSTOK_TZ);
	const loungeApptStart = new Date(todayVladBounds.startUtc.getTime() + 14 * 60 * 60_000 + 30 * 60_000); // 14:30 Vladivostok

	before(async () => {
		process.env.DENTE_AUTH_TOKEN_SECRET =
			process.env.DENTE_AUTH_TOKEN_SECRET || "08x-z14-z18-booking-lounge-secret-32-chars!";
		process.env.DENTE_SMS_PROVIDER = "smsru";
		process.env.DENTE_SMS_API_ID = "synthetic-smsru-z18-key";
		process.env.DENTE_SMS_BASE_URL = "https://sms.ru";

		resetRateLimitsForTesting();
		patientAToken = signPortalToken(PATIENT_A_ID, ORG_ID);
		patientBToken = signPortalToken(PATIENT_B_ID, ORG_ID);
		staffHeaders = signStaffHeaders(ORG_ID, ADMIN_ID);

		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Стоматология Тихий Океан",
				inn: "2536000014",
				clinicMode: "small_clinic",
				clinicSchedule: {
					monday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
					tuesday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
					wednesday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
					thursday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
					friday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
					saturday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
					sunday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
					requireSmsVerification: false,
					minCancellationHours: 2,
				},
			});

			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Клиника Восток",
				address: "г. Владивосток, ул. Океанский пр-т, 15",
				phone: "+7 (423) 222-14-18",
				timezone: VLADIVOSTOK_TZ,
			});

			await tx.insert(chairs).values({
				id: CHAIR_ID,
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				name: "Кабинет 1 (Терапия)",
				isActive: true,
			});

			await tx.insert(users).values([
				{
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Соколов Андрей Владимирович",
					role: "doctor",
					email: "sokolov-z14@dente.local",
					isActive: true,
					specialties: ["Терапевт"],
				},
				{
					id: ADMIN_ID,
					organizationId: ORG_ID,
					fullName: "Смирнова Елена Олеговна",
					role: "administrator",
					email: "admin-z14@dente.local",
					isActive: true,
				},
			]);

			await tx.insert(patients).values([
				{
					id: PATIENT_A_ID,
					organizationId: ORG_ID,
					fullName: "Морозова Ольга Дмитриевна",
					phone: "+79141112233",
					status: "active",
				},
				{
					id: PATIENT_B_ID,
					organizationId: ORG_ID,
					fullName: "Кузнецов Сергей Петрович",
					phone: "+79141112244",
					status: "active",
				},
				{
					id: LOUNGE_PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Константинопольский Александр Сергеевич",
					phone: "+79998887766",
					birthDate: "1987-04-12",
					status: "active",
				},
			]);

			await tx.insert(appointments).values([
				{
					id: APPT_COMPLETED_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_A_ID,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					status: "completed",
					startsAt: new Date(now.getTime() + 48 * 60 * 60_000),
					endsAt: new Date(now.getTime() + 48 * 60 * 60_000 + 30 * 60_000),
					reason: "Завершённый осмотр",
				},
				{
					id: APPT_CANCELLED_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_A_ID,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					status: "cancelled",
					startsAt: new Date(now.getTime() + 50 * 60 * 60_000),
					endsAt: new Date(now.getTime() + 50 * 60 * 60_000 + 30 * 60_000),
					reason: "Уже отменённый приём",
				},
				{
					id: APPT_IN_TREATMENT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_A_ID,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					status: "in_treatment",
					startsAt: new Date(now.getTime() + 52 * 60 * 60_000),
					endsAt: new Date(now.getTime() + 52 * 60 * 60_000 + 30 * 60_000),
					reason: "Пациент в кресле",
				},
				{
					id: APPT_PAST_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_A_ID,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					status: "planned",
					startsAt: new Date(now.getTime() - 3 * 60 * 60_000),
					endsAt: new Date(now.getTime() - 2.5 * 60 * 60_000),
					reason: "Прошедший приём",
				},
				{
					id: APPT_CUTOFF_SOON_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_A_ID,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					status: "planned",
					startsAt: new Date(now.getTime() + 45 * 60_000), // 45 min < 2h cutoff
					endsAt: new Date(now.getTime() + 75 * 60_000),
					reason: "Срочный приём скоро",
				},
				{
					id: APPT_CANCEL_OK_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_A_ID,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					status: "planned",
					startsAt: new Date(now.getTime() + 6 * 60 * 60_000), // 6h > 2h cutoff
					endsAt: new Date(now.getTime() + 6.5 * 60 * 60_000),
					reason: "Плановая консультация",
				},
				{
					id: APPT_LOUNGE_TODAY_ID,
					organizationId: ORG_ID,
					patientId: LOUNGE_PATIENT_ID,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					status: "arrived",
					startsAt: loungeApptStart,
					endsAt: new Date(loungeApptStart.getTime() + 30 * 60_000),
					diagnosisMkb10: "K04.5",
					reason: "Удаление кисты зуба 36",
					comment: "Конфиденциальный комментарий врача про острую боль",
				},
				{
					id: APPT_REMINDER_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_B_ID,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					status: "planned",
					startsAt: reminderApptStart,
					endsAt: new Date(reminderApptStart.getTime() + 30 * 60_000),
					reason: "Приём с напоминанием",
				},
			]);

			// Pre-seed queued reminder for APPT_CANCEL_OK_ID to verify invalidation upon portal cancel
			await tx.insert(communicationOutbox).values({
				organizationId: ORG_ID,
				patientId: PATIENT_A_ID,
				channel: "sms",
				intent: "appointment_confirmation",
				scope: "service",
				recipientAddress: "79141112233",
				body: "Напоминание о записи, которая будет отменена в портале",
				status: "queued",
				dedupeKey: buildAppointmentReminderDedupeKey(
					APPT_CANCEL_OK_ID,
					24,
					new Date(now.getTime() + 6 * 60 * 60_000),
				),
				scheduledAt: now,
				nextAttemptAt: now,
			});

			await tx.insert(communicationSettings).values({
				organizationId: ORG_ID,
				timezone: VLADIVOSTOK_TZ,
				quietHoursStartMinute: 0,
				quietHoursEndMinute: 0, // quiet hours disabled for deterministic dispatch test
				deferServiceInQuietHours: false,
				blockMarketingInQuietHours: false,
				dailyLimitPerPatient: 10,
				maxAttempts: 3,
				retryBaseSeconds: 60,
				retryMaxSeconds: 300,
				channelFallbackJson: '["sms"]',
				appointmentReminderEnabled: true,
				appointmentReminderLeadHoursJson: "[24]",
				appointmentReminderWindowMinutes: 90,
			});

			await tx.insert(communicationTemplates).values({
				id: TEMPLATE_REMINDER_ID,
				organizationId: ORG_ID,
				title: "Напоминание о приёме",
				channel: "sms",
				intent: "appointment_confirmation",
				audienceRole: "patient",
				body: "{patient}, ждём вас {date} в {time}, {clinic}.",
				variablesJson: '["patient","date","time","clinic"]',
				isActive: true,
			});
		});

		app = createTenantTestApp();
		await app.register(
			async (instance) => {
				await registerPublicBookingRoutes(instance);
			},
			{ prefix: "/api/public/booking" },
		);
		await app.register(portalRoutes, { prefix: "/api/portal" });
		await registerDashboardRoutes(app);
		await app.ready();
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		if (app) {
			await app.close();
		}
		resetRateLimitsForTesting();
		process.env = originalEnv;
	});

	it("Z14-A1: 2 concurrent online bookings for exact same slot -> exactly 1 success (200), 1 Conflict (409 + alternatives), 1 DB row", async () => {
		// 2029-07-16 Monday: 14:00-14:30 Vladivostok (+10) = 04:00Z-04:30Z
		const startsAt = "2029-07-16T04:00:00.000Z";
		const endsAt = "2029-07-16T04:30:00.000Z";

		const [res1, res2] = await Promise.all([
			app.inject({
				method: "POST",
				url: `/api/public/booking/${ORG_ID}/book`,
				payload: {
					doctorId: DOCTOR_ID,
					startsAt,
					endsAt,
					patientName: "Гонщик Первый Иванович",
					patientPhone: "+79147000001",
					idempotencyKey: generateUuidV7(),
				},
			}),
			app.inject({
				method: "POST",
				url: `/api/public/booking/${ORG_ID}/book`,
				payload: {
					doctorId: DOCTOR_ID,
					startsAt,
					endsAt,
					patientName: "Гонщик Второй Петрович",
					patientPhone: "+79147000002",
					idempotencyKey: generateUuidV7(),
				},
			}),
		]);

		const statuses = [res1.statusCode, res2.statusCode].sort((a, b) => a - b);
		assert.deepEqual(statuses, [200, 409], `Expected [200, 409], got [${res1.statusCode}: ${res1.body}, ${res2.statusCode}: ${res2.body}]`);

		const conflictRes = res1.statusCode === 409 ? res1 : res2;
		const conflictBody = conflictRes.json();
		assert.equal(conflictBody.error, "SlotConflict");
		assert.ok(
			typeof conflictBody.message === "string" && conflictBody.message.includes("заняли"),
			`Expected clear Russian conflict message, got: ${JSON.stringify(conflictBody)}`,
		);
		assert.ok(
			Array.isArray(conflictBody.nearestAlternativeSlots) &&
				conflictBody.nearestAlternativeSlots.length >= 1,
			`Expected nearestAlternativeSlots on 409 conflict, got: ${JSON.stringify(conflictBody)}`,
		);

		const createdRows = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ id: appointments.id })
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, ORG_ID),
						eq(appointments.doctorUserId, DOCTOR_ID),
						eq(appointments.startsAt, new Date(startsAt)),
					),
				),
		);
		assert.equal(createdRows.length, 1, "Database must contain strictly 1 appointment for the contested slot");
	});

	it("Z14-A2: 2 concurrent online bookings with partial interval overlap (10:00-11:00 vs 10:30-11:00) -> 1 success, 1 409, and idempotency replay creates 0 duplicate CRM leads", async () => {
		// 2029-07-17 Tuesday: 10:00-11:00 Vladivostok (+10) = 00:00Z-01:00Z vs 10:30-11:00 = 00:30Z-01:00Z
		const replayKey = generateUuidV7();
		const [res1, res2] = await Promise.all([
			app.inject({
				method: "POST",
				url: `/api/public/booking/${ORG_ID}/book`,
				payload: {
					doctorId: DOCTOR_ID,
					startsAt: "2029-07-17T00:00:00.000Z",
					endsAt: "2029-07-17T01:00:00.000Z",
					patientName: "Интервалов Олег Николаевич",
					patientPhone: "+79147000011",
					idempotencyKey: replayKey,
				},
			}),
			app.inject({
				method: "POST",
				url: `/api/public/booking/${ORG_ID}/book`,
				payload: {
					doctorId: DOCTOR_ID,
					startsAt: "2029-07-17T00:30:00.000Z",
					endsAt: "2029-07-17T01:00:00.000Z",
					patientName: "Пересеченцев Игорь Павлович",
					patientPhone: "+79147000012",
					idempotencyKey: generateUuidV7(),
				},
			}),
		]);

		const statuses = [res1.statusCode, res2.statusCode].sort((a, b) => a - b);
		assert.deepEqual(statuses, [200, 409], `Expected [200, 409] for partial overlap, got [${res1.statusCode}, ${res2.statusCode}]`);

		// Verify idempotency replay of the winner does NOT create a duplicate CRM lead
		const winnerPhone = res1.statusCode === 200 ? "+79147000011" : "+79147000012";
		const winnerKey = res1.statusCode === 200 ? replayKey : generateUuidV7();
		if (res1.statusCode === 200) {
			const replayRes = await app.inject({
				method: "POST",
				url: `/api/public/booking/${ORG_ID}/book`,
				payload: {
					doctorId: DOCTOR_ID,
					startsAt: "2029-07-17T00:00:00.000Z",
					endsAt: "2029-07-17T01:00:00.000Z",
					patientName: "Интервалов Олег Николаевич",
					patientPhone: winnerPhone,
					idempotencyKey: winnerKey,
				},
			});
			assert.equal(replayRes.statusCode, 200, replayRes.body);

			const leadRows = await withFixtureTenant(ORG_ID, (tx) =>
				tx
					.select({ id: crmLeads.id })
					.from(crmLeads)
					.where(
						and(
							eq(crmLeads.organizationId, ORG_ID),
							eq(crmLeads.phone, winnerPhone),
						),
					),
			);
			assert.equal(leadRows.length, 1, "Idempotency replay must not create duplicate CRM leads");
		}
	});

	it("Z14-B: Portal cancel/reschedule enforces BOLA (404), strict 409 on completed/cancelled/in_treatment/past, clinicTimezone cutoff, and invalidates queued reminders", async () => {
		// 1. BOLA: Patient B attempts to cancel and reschedule Patient A's appointment -> 404
		const bolaCancel = await app.inject({
			method: "PATCH",
			url: `/api/portal/appointments/${APPT_CANCEL_OK_ID}/cancel`,
			headers: { authorization: `Bearer ${patientBToken}` },
			payload: { reason: "Чужая отмена" },
		});
		assert.equal(bolaCancel.statusCode, 404, bolaCancel.body);

		const bolaReschedule = await app.inject({
			method: "PATCH",
			url: `/api/portal/appointments/${APPT_CANCEL_OK_ID}/reschedule`,
			headers: { authorization: `Bearer ${patientBToken}` },
			payload: {
				startsAt: "2029-07-18T00:00:00.000Z",
				endsAt: "2029-07-18T00:30:00.000Z",
			},
		});
		assert.equal(bolaReschedule.statusCode, 404, bolaReschedule.body);

		// 2. Non-mutable statuses & past appointment -> strict 409 Conflict
		for (const [label, apptId] of [
			["completed", APPT_COMPLETED_ID],
			["cancelled", APPT_CANCELLED_ID],
			["in_treatment", APPT_IN_TREATMENT_ID],
			["past", APPT_PAST_ID],
		] as const) {
			const resCancel = await app.inject({
				method: "PATCH",
				url: `/api/portal/appointments/${apptId}/cancel`,
				headers: { authorization: `Bearer ${patientAToken}` },
				payload: { reason: `Попытка отмены ${label}` },
			});
			assert.equal(resCancel.statusCode, 409, `Cancel ${label} must return 409, got ${resCancel.statusCode}: ${resCancel.body}`);

			const resReschedule = await app.inject({
				method: "PATCH",
				url: `/api/portal/appointments/${apptId}/reschedule`,
				headers: { authorization: `Bearer ${patientAToken}` },
				payload: {
					startsAt: "2029-07-18T01:00:00.000Z",
					endsAt: "2029-07-18T01:30:00.000Z",
				},
			});
			assert.equal(resReschedule.statusCode, 409, `Reschedule ${label} must return 409, got ${resReschedule.statusCode}: ${resReschedule.body}`);
		}

		// 3. Cutoff window (45 min < 2h minCancellationHours) -> 409 CancellationCutoffExceeded with Vladivostok local time
		const cutoffRes = await app.inject({
			method: "PATCH",
			url: `/api/portal/appointments/${APPT_CUTOFF_SOON_ID}/cancel`,
			headers: { authorization: `Bearer ${patientAToken}` },
			payload: { reason: "Не успеваю" },
		});
		assert.equal(cutoffRes.statusCode, 409, cutoffRes.body);
		const cutoffBody = cutoffRes.json();
		assert.equal(cutoffBody.error, "CancellationCutoffExceeded");
		const expectedVladTime = formatInClinicTz(
			new Date(now.getTime() + 45 * 60_000),
			VLADIVOSTOK_TZ,
			"DD.MM.YYYY HH:mm",
		);
		assert.ok(
			cutoffBody.message.includes(expectedVladTime),
			`Expected Vladivostok local time ${expectedVladTime} in cutoff message, got: ${cutoffBody.message}`,
		);

		// 4. Valid cancel (6h > 2h cutoff) -> 200 OK + invalidates queued reminder
		const okCancel = await app.inject({
			method: "PATCH",
			url: `/api/portal/appointments/${APPT_CANCEL_OK_ID}/cancel`,
			headers: { authorization: `Bearer ${patientAToken}` },
			payload: { reason: "Изменились планы" },
		});
		assert.equal(okCancel.statusCode, 200, okCancel.body);
		assert.equal(okCancel.json().appointment.status, "cancelled");

		const remainingReminders = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ id: communicationOutbox.id })
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_ID),
						eq(communicationOutbox.patientId, PATIENT_A_ID),
					),
				),
		);
		assert.equal(remainingReminders.length, 0, "Queued reminder must be invalidated after portal cancellation");

		// 5. Repeat cancel of now-cancelled appointment -> 409 AppointmentAlreadyCancelled
		const repeatCancel = await app.inject({
			method: "PATCH",
			url: `/api/portal/appointments/${APPT_CANCEL_OK_ID}/cancel`,
			headers: { authorization: `Bearer ${patientAToken}` },
			payload: {},
		});
		assert.equal(repeatCancel.statusCode, 409, repeatCancel.body);
		assert.equal(repeatCancel.json().error, "AppointmentAlreadyCancelled");
	});

	it("Z14-C: GET /api/dashboard/lounge-queue enforces 152-FZ server-side masking (0 full name, phone, DOB, diagnosis, comment, or patientId in JSON)", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/dashboard/lounge-queue",
			headers: staffHeaders,
		});
		assert.equal(res.statusCode, 200, res.body);
		const rawJson = res.body;

		// Strict 152-FZ / 323-FZ ст. 13 negative assertions on wire payload
		for (const forbidden of [
			"Константинопольский",
			"Александр",
			"Сергеевич",
			"79998887766",
			"1987-04-12",
			"K04.5",
			"Удаление кисты",
			"острую боль",
			LOUNGE_PATIENT_ID,
		]) {
			assert.equal(
				rawJson.includes(forbidden),
				false,
				`152-FZ LEAK: lounge-queue JSON must never contain "${forbidden}". Body: ${rawJson}`,
			);
		}

		const body = res.json();
		assert.equal(body.clinic.timezone, VLADIVOSTOK_TZ);
		assert.equal(body.dateYmd, todayVladYmd);
		const loungeRow = body.items.find(
			(item: { id?: string }) => item.id === APPT_LOUNGE_TODAY_ID,
		);
		assert.ok(loungeRow, `Expected today's lounge appointment in items: ${rawJson}`);
		assert.equal(loungeRow.patientDisplay, maskLoungePatientName("Константинопольский Александр Сергеевич"));
		assert.equal(loungeRow.patientDisplay, "К*** А. С.");
		assert.equal(loungeRow.doctorName, "Соколов А. В.");
		assert.equal(loungeRow.cabinetNumber, "Кабинет 1");
		assert.equal(loungeRow.cabinetName, "Терапия");
		assert.equal(loungeRow.status, "calling");
		assert.equal(loungeRow.scheduledTime, "14:30");
	});

	it("Z18: Concurrent reminder scheduling & dispatch produce strictly 1 SMS send, reschedule issues new reminder, and ephemeral retention prunes stale rows", async () => {
		// 1. Concurrent scheduleAppointmentReminders (2 parallel ticks) -> strictly 1 outbox row
		await Promise.all([
			scheduleAppointmentReminders({ organizationId: ORG_ID, now }),
			scheduleAppointmentReminders({ organizationId: ORG_ID, now }),
		]);

		const initialDedupeKey = buildAppointmentReminderDedupeKey(
			APPT_REMINDER_ID,
			24,
			reminderApptStart,
		);
		const queuedRows = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ id: communicationOutbox.id, body: communicationOutbox.body, status: communicationOutbox.status })
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_ID),
						eq(communicationOutbox.dedupeKey, initialDedupeKey),
					),
				),
		);
		assert.equal(queuedRows.length, 1, "Concurrent reminder schedulers must enqueue strictly 1 row");
		assert.equal(queuedRows[0]?.status, "queued");

		// 2. Concurrent dispatchDueMessages across 2 workers -> strictly 1 external SMS gateway call
		const prevFetch = globalThis.fetch;
		let smsGatewayCalls = 0;
		globalThis.fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
			const urlStr =
				typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (urlStr.includes("sms.ru")) {
				smsGatewayCalls += 1;
				// Small artificial latency to widen concurrency overlap between worker-1 and worker-2
				await new Promise((resolve) => setTimeout(resolve, 25));
				return new Response(
					JSON.stringify({
						status: "OK",
						status_code: 100,
						sms: {
							"79141112244": {
								status: "OK",
								status_code: 100,
								sms_id: `sms-z18-${smsGatewayCalls}`,
							},
						},
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return prevFetch(input, init);
		};

		try {
			const [reportA, reportB] = await Promise.all([
				dispatchDueMessages({
					organizationId: ORG_ID,
					workerId: "worker-alpha",
					batchSize: 10,
					now,
				}),
				dispatchDueMessages({
					organizationId: ORG_ID,
					workerId: "worker-beta",
					batchSize: 10,
					now,
				}),
			]);

			assert.equal(reportA.sent + reportB.sent, 1, `Expected 1 total sent across 2 workers, got A=${JSON.stringify(reportA)} B=${JSON.stringify(reportB)}`);
			assert.equal(reportA.claimed + reportB.claimed, 1, "FOR UPDATE SKIP LOCKED must claim each row exactly once");
			assert.equal(smsGatewayCalls, 1, "External SMS gateway must be called strictly once");
		} finally {
			globalThis.fetch = prevFetch;
		}

		// 3. Reschedule edge case: old reminder is 'sent', appointment moves +3 days -> new reminder MUST be enqueued!
		const rescheduledStart = new Date(reminderApptStart.getTime() + 3 * 24 * 60 * 60_000);
		await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.update(appointments)
				.set({
					startsAt: rescheduledStart,
					endsAt: new Date(rescheduledStart.getTime() + 30 * 60_000),
				})
				.where(
					and(
						eq(appointments.organizationId, ORG_ID),
						eq(appointments.id, APPT_REMINDER_ID),
					),
				),
		);

		const shiftedNow = new Date(rescheduledStart.getTime() - 24 * 60 * 60_000);
		const rescheduleScheduleReport = await scheduleAppointmentReminders({
			organizationId: ORG_ID,
			now: shiftedNow,
		});
		assert.equal(
			rescheduleScheduleReport.queued,
			1,
			`Rescheduled appointment must generate a new reminder: ${JSON.stringify(rescheduleScheduleReport)}`,
		);

		// Repeat tick on rescheduled time -> 0 duplicates
		const repeatRescheduleReport = await scheduleAppointmentReminders({
			organizationId: ORG_ID,
			now: shiftedNow,
		});
		assert.equal(repeatRescheduleReport.queued, 0);
		assert.equal(repeatRescheduleReport.alreadyQueued, 1);

		// 4. Ephemeral DB retention: deletes stale OTP/revoked tokens/slot leases/staff sessions while preserving fresh rows
		const staleOtpId = fixtureUuid(NS, 201);
		const freshOtpId = fixtureUuid(NS, 202);
		const staleRevokedId = fixtureUuid(NS, 203);
		const freshRevokedId = fixtureUuid(NS, 204);
		const staleLeaseId = fixtureUuid(NS, 205);
		const freshLeaseId = fixtureUuid(NS, 206);
		const staleSessionId = fixtureUuid(NS, 207);
		const freshSessionId = fixtureUuid(NS, 208);

		const staleOtpHash = await hashCredential("111222");
		const freshOtpHash = await hashCredential("333444");

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(portalOtpCodes).values([
				{
					id: staleOtpId,
					organizationId: ORG_ID,
					patientId: PATIENT_A_ID,
					phone: "79141112233",
					codeHash: staleOtpHash,
					channel: "sms",
					deliveryStatus: "sent",
					expiresAt: new Date(now.getTime() - 15 * 86_400_000),
				},
				{
					id: freshOtpId,
					organizationId: ORG_ID,
					patientId: PATIENT_A_ID,
					phone: "79141112233",
					codeHash: freshOtpHash,
					channel: "sms",
					deliveryStatus: "sent",
					expiresAt: new Date(now.getTime() + 5 * 60_000),
				},
			]);

			await tx.insert(portalRevokedTokens).values([
				{
					id: staleRevokedId,
					organizationId: ORG_ID,
					patientId: PATIENT_A_ID,
					tokenHash: `stale-revoked-${NS}`,
					expiresAt: new Date(now.getTime() - 10 * 86_400_000),
				},
				{
					id: freshRevokedId,
					organizationId: ORG_ID,
					patientId: PATIENT_A_ID,
					tokenHash: `fresh-revoked-${NS}`,
					expiresAt: new Date(now.getTime() + 10 * 86_400_000),
				},
			]);

			await tx.insert(scheduleSlotLeases).values([
				{
					id: staleLeaseId,
					organizationId: ORG_ID,
					chairId: CHAIR_ID,
					doctorUserId: DOCTOR_ID,
					startsAt: new Date(now.getTime() - 3 * 86_400_000),
					endsAt: new Date(now.getTime() - 3 * 86_400_000 + 30 * 60_000),
					leaseToken: `stale-lease-${NS}`,
					holderSessionId: "sess-stale",
					expiresAt: new Date(now.getTime() - 3 * 86_400_000),
				},
				{
					id: freshLeaseId,
					organizationId: ORG_ID,
					chairId: CHAIR_ID,
					doctorUserId: DOCTOR_ID,
					startsAt: new Date(now.getTime() + 3600_000),
					endsAt: new Date(now.getTime() + 5400_000),
					leaseToken: `fresh-lease-${NS}`,
					holderSessionId: "sess-fresh",
					expiresAt: new Date(now.getTime() + 90_000),
				},
			]);

			await tx.insert(staffSessions).values([
				{
					id: staleSessionId,
					organizationId: ORG_ID,
					userId: ADMIN_ID,
					sessionKey: `stale-key-${NS}`,
					tokenHash: `stale-sess-hash-${NS}`,
					expiresAt: new Date(now.getTime() - 45 * 86_400_000),
				},
				{
					id: freshSessionId,
					organizationId: ORG_ID,
					userId: ADMIN_ID,
					sessionKey: `fresh-key-${NS}`,
					tokenHash: `fresh-sess-hash-${NS}`,
					expiresAt: new Date(now.getTime() + 86_400_000),
				},
			]);
		});

		const retentionReport = await runEphemeralRecordsRetentionBatch({
			organizationId: ORG_ID,
			now,
		});
		assert.equal(retentionReport.deletedPortalOtpCodes, 1);
		assert.equal(retentionReport.deletedPortalRevokedTokens, 1);
		assert.equal(retentionReport.deletedScheduleSlotLeases, 1);
		assert.equal(retentionReport.deletedStaffSessions, 1);
		assert.equal(retentionReport.totalDeleted, 4);

		// Confirm fresh records remain intact
		const [remOtp, remRevoked, remLeases, remSessions] = await withFixtureTenant(ORG_ID, async (tx) => {
			const otps = await tx
				.select({ id: portalOtpCodes.id })
				.from(portalOtpCodes)
				.where(eq(portalOtpCodes.organizationId, ORG_ID));
			const revoked = await tx
				.select({ id: portalRevokedTokens.id })
				.from(portalRevokedTokens)
				.where(eq(portalRevokedTokens.organizationId, ORG_ID));
			const leases = await tx
				.select({ id: scheduleSlotLeases.id })
				.from(scheduleSlotLeases)
				.where(eq(scheduleSlotLeases.organizationId, ORG_ID));
			const sessions = await tx
				.select({ id: staffSessions.id })
				.from(staffSessions)
				.where(eq(staffSessions.organizationId, ORG_ID));
			return [otps, revoked, leases, sessions] as const;
		});

		assert.deepEqual(remOtp.map((r) => r.id), [freshOtpId]);
		assert.deepEqual(remRevoked.map((r) => r.id), [freshRevokedId]);
		assert.deepEqual(remLeases.map((r) => r.id), [freshLeaseId]);
		assert.deepEqual(remSessions.map((r) => r.id), [freshSessionId]);
	});
});
