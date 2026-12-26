import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import {
	PUBLIC_BOOKING_SETTING_KEYS,
	generateUuidV7,
} from "@dental/shared";
import {
	appointments,
	chairs,
	clinicSettingsV2,
	clinics,
	organizations,
	patients,
	protocolTemplates,
	users,
} from "../../db/schema.js";
import { registerPublicBookingRoutes } from "../../routes/publicBooking/index.js";
import { registerResolvedAndBatchRoutes } from "../../routes/settingsV2/resolvedAndBatchRoutes.js";
import registerTemplateRoutes from "../../routes/templates.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { getRequestIdentity } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "publicBookingPolicyAndTemplatesRbac6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const CLINIC_B = fixtureUuid(NS, 4);
const CHAIR_A = fixtureUuid(NS, 5);
const CHAIR_B = fixtureUuid(NS, 6);
const OWNER_A = fixtureUuid(NS, 10);
const ADMIN_A = fixtureUuid(NS, 11);
const DOCTOR_A = fixtureUuid(NS, 12);
const DOCTOR_OFF_A = fixtureUuid(NS, 13);
const DOCTOR_B = fixtureUuid(NS, 14);
const PATIENT_A = fixtureUuid(NS, 20);

function makeStaffHeaders(orgId: string, userId: string, role: string): Record<string, string> {
	const clinicToken = signToken({ organizationId: orgId }, authTokenSecret());
	const staffToken = signToken(
		{ organizationId: orgId, userId, role },
		authTokenSecret(),
	);
	return {
		"x-dente-clinic-token": clinicToken,
		"x-dente-staff-token": staffToken,
		"idempotency-key": generateUuidV7(),
	};
}

function addDaysYmd(days: number): string {
	const d = new Date(Date.now() + days * 86_400_000);
	return d.toISOString().slice(0, 10);
}

function nextWeekdayIso(minDaysAhead: number, maxDaysAhead: number, hourUtc = 10): { date: string; startsAt: string; endsAt: string } {
	for (let d = minDaysAhead; d <= maxDaysAhead; d++) {
		const dt = new Date(Date.now() + d * 86_400_000);
		if (dt.getUTCDay() !== 0) {
			const ymd = dt.toISOString().slice(0, 10);
			return {
				date: ymd,
				startsAt: `${ymd}T${String(hourUtc).padStart(2, "0")}:00:00.000Z`,
				endsAt: `${ymd}T${String(hourUtc).padStart(2, "0")}:30:00.000Z`,
			};
		}
	}
	const fallback = new Date(Date.now() + minDaysAhead * 86_400_000);
	const ymd = fallback.toISOString().slice(0, 10);
	return {
		date: ymd,
		startsAt: `${ymd}T${String(hourUtc).padStart(2, "0")}:00:00.000Z`,
		endsAt: `${ymd}T${String(hourUtc).padStart(2, "0")}:30:00.000Z`,
	};
}

describe("Public Booking Policy SSOT (settings/v2 -> PG18) & POST /api/templates RBAC 6G", () => {
	let app: FastifyInstance;
	let dbAvailable = true;

	before(async () => {
		try {
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
			const fullWeekSchedule = {
				monday: { isWorking: true, startsAt: "08:00", endsAt: "20:00" },
				tuesday: { isWorking: true, startsAt: "08:00", endsAt: "20:00" },
				wednesday: { isWorking: true, startsAt: "08:00", endsAt: "20:00" },
				thursday: { isWorking: true, startsAt: "08:00", endsAt: "20:00" },
				friday: { isWorking: true, startsAt: "08:00", endsAt: "20:00" },
				saturday: { isWorking: true, startsAt: "08:00", endsAt: "20:00" },
				sunday: { isWorking: true, startsAt: "08:00", endsAt: "20:00" },
			};
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_A,
					name: "Клиника А (Policy Test)",
					clinicMode: "small_clinic",
					clinicSchedule: fullWeekSchedule,
				});
				await tx.insert(clinics).values({
					id: CLINIC_A,
					organizationId: ORG_A,
					name: "Филиал А",
					timezone: "UTC",
				});
				await tx.insert(chairs).values({
					id: CHAIR_A,
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					name: "Кресло А1",
					isActive: true,
				});
				await tx.insert(users).values([
					{
						id: OWNER_A,
						organizationId: ORG_A,
						fullName: "Владелец А",
						role: "owner",
						isActive: true,
						isMedicalWorker: true,
					},
					{
						id: ADMIN_A,
						organizationId: ORG_A,
						fullName: "Администратор А",
						role: "administrator",
						isActive: true,
						isMedicalWorker: false,
					},
					{
						id: DOCTOR_A,
						organizationId: ORG_A,
						fullName: "Врач Активный А",
						role: "doctor",
						isActive: true,
						specialties: ["Терапевт"],
						workingHours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
							weekday,
							enabled: true,
							start: "08:00",
							end: "20:00",
						})),
					},
					{
						id: DOCTOR_OFF_A,
						organizationId: ORG_A,
						fullName: "Врач Без Смен А",
						role: "doctor",
						isActive: true,
						specialties: ["Хирург"],
						workingHours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
							weekday,
							enabled: false,
							start: "08:00",
							end: "20:00",
						})),
					},
				]);
				await tx.insert(patients).values({
					id: PATIENT_A,
					organizationId: ORG_A,
					fullName: "Лимитированный Пациент",
					phone: "+79995550011",
					status: "active",
				});
				const activeSlot = nextWeekdayIso(2, 3, 12);
				await tx.insert(appointments).values({
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A,
					status: "planned",
					startsAt: new Date(activeSlot.startsAt),
					endsAt: new Date(activeSlot.endsAt),
					reason: "Активная бронь",
				});
			});

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_B,
					name: "Клиника Б (Zero-Seed Defaults)",
					clinicMode: "small_clinic",
					clinicSchedule: fullWeekSchedule,
				});
				await tx.insert(clinics).values({
					id: CLINIC_B,
					organizationId: ORG_B,
					name: "Филиал Б",
					timezone: "UTC",
				});
				await tx.insert(chairs).values({
					id: CHAIR_B,
					organizationId: ORG_B,
					clinicId: CLINIC_B,
					name: "Кресло Б1",
					isActive: true,
				});
				await tx.insert(users).values({
					id: DOCTOR_B,
					organizationId: ORG_B,
					fullName: "Врач Б",
					role: "doctor",
					isActive: true,
					specialties: ["Терапевт"],
				});
			});
		} catch (err) {
			if (!isDatabaseUnavailable(err)) throw err;
			dbAvailable = false;
		}

		app = createTenantTestApp();
		app.addHook("onRequest", async (req) => {
			getRequestIdentity(req);
		});
		registerResolvedAndBatchRoutes(app);
		await registerTemplateRoutes(app);
		await app.register(
			async (inst) => {
				await registerPublicBookingRoutes(inst);
			},
			{ prefix: "/api/public/booking" },
		);
		await app.ready();
	});

	after(async () => {
		if (dbAvailable) {
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
		}
		await app?.close();
	});

	it("1. Zero-Seed Day 1 clinic B returns safe defaults without secrets and works with no clinic_settings_v2 rows", async () => {
		assert.ok(dbAvailable, "DB unavailable");
		const res = await app.inject({
			method: "GET",
			url: `/api/public/booking/${ORG_B}/clinic-info`,
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = res.json() as { bookingPolicy: Record<string, unknown> };
		assert.equal(body.bookingPolicy.bookingHorizonDays, 14);
		assert.equal(body.bookingPolicy.slotDurationMinutes, 30);
		assert.equal(body.bookingPolicy.honeypotSpamShield, true);
		assert.equal("maxActiveBookingsPerPhone" in body.bookingPolicy, false, "Internal anti-spam threshold must not leak in public GET");
		assert.equal("onlyDoctorsWithActiveShifts" in body.bookingPolicy, false, "Internal filter flag must not leak in public GET");
	});

	it("2. settings/v2 rejects invalid bookingHorizonDays: 999 (400) and non-admin write (403)", async () => {
		assert.ok(dbAvailable, "DB unavailable");
		const doctorWrite = await app.inject({
			method: "PUT",
			url: "/api/settings/v2/batch",
			headers: makeStaffHeaders(ORG_A, DOCTOR_A, "doctor"),
			payload: {
				items: [
					{
						scopeType: "org",
						scopeId: ORG_A,
						key: PUBLIC_BOOKING_SETTING_KEYS.bookingHorizonDays,
						value: 3,
					},
				],
			},
		});
		assert.equal(doctorWrite.statusCode, 403, doctorWrite.body);

		const invalidHorizon = await app.inject({
			method: "PUT",
			url: "/api/settings/v2/batch",
			headers: makeStaffHeaders(ORG_A, OWNER_A, "owner"),
			payload: {
				items: [
					{
						scopeType: "org",
						scopeId: ORG_A,
						key: PUBLIC_BOOKING_SETTING_KEYS.bookingHorizonDays,
						value: 999,
					},
				],
			},
		});
		assert.equal(invalidHorizon.statusCode, 400, invalidHorizon.body);
	});

	it("3. settings/v2 policies saved by ORG_A govern publicBooking strictly and do NOT leak to ORG_B", async () => {
		assert.ok(dbAvailable, "DB unavailable");
		const saveRes = await app.inject({
			method: "PUT",
			url: "/api/settings/v2/batch",
			headers: makeStaffHeaders(ORG_A, OWNER_A, "owner"),
			payload: {
				items: [
					{ scopeType: "org", scopeId: ORG_A, key: PUBLIC_BOOKING_SETTING_KEYS.bookingHorizonDays, value: 3 },
					{ scopeType: "org", scopeId: ORG_A, key: PUBLIC_BOOKING_SETTING_KEYS.maxActiveBookingsPerPhone, value: 1 },
					{ scopeType: "org", scopeId: ORG_A, key: PUBLIC_BOOKING_SETTING_KEYS.requirePhoneOtp, value: true },
					{ scopeType: "org", scopeId: ORG_A, key: PUBLIC_BOOKING_SETTING_KEYS.honeypotSpamShield, value: true },
					{ scopeType: "org", scopeId: ORG_A, key: PUBLIC_BOOKING_SETTING_KEYS.allowedServicesMode, value: "consultations_only" },
					{ scopeType: "org", scopeId: ORG_A, key: PUBLIC_BOOKING_SETTING_KEYS.onlyDoctorsWithActiveShifts, value: true },
					{ scopeType: "org", scopeId: ORG_A, key: PUBLIC_BOOKING_SETTING_KEYS.slotDurationMinutes, value: 60 },
					{ scopeType: "org", scopeId: ORG_A, key: PUBLIC_BOOKING_SETTING_KEYS.minHoursBeforeAppointment, value: 4 },
				],
			},
		});
		assert.equal(saveRes.statusCode, 200, saveRes.body);

		// Another browser (no localStorage) sees ORG_A policy via public endpoint
		const infoA = await app.inject({ method: "GET", url: `/api/public/booking/${ORG_A}/clinic-info` });
		assert.equal(infoA.statusCode, 200);
		assert.equal(infoA.json().bookingPolicy.bookingHorizonDays, 3);
		assert.equal(infoA.json().bookingPolicy.slotDurationMinutes, 60);

		// ORG_B unaffected (cross-tenant isolation)
		const infoB = await app.inject({ method: "GET", url: `/api/public/booking/${ORG_B}/clinic-info` });
		assert.equal(infoB.statusCode, 200);
		assert.equal(infoB.json().bookingPolicy.bookingHorizonDays, 14);
		assert.equal(infoB.json().bookingPolicy.slotDurationMinutes, 30);

		// Horizon exceeded on ORG_A -> 400; allowed on ORG_B -> 200
		const farDate = addDaysYmd(10);
		const farSlotsA = await app.inject({
			method: "GET",
			url: `/api/public/booking/${ORG_A}/slots?date=${farDate}`,
		});
		assert.equal(farSlotsA.statusCode, 400, farSlotsA.body);
		assert.equal(farSlotsA.json().error, "BookingHorizonExceeded");

		const farSlotsB = await app.inject({
			method: "GET",
			url: `/api/public/booking/${ORG_B}/slots?date=${farDate}`,
		});
		assert.equal(farSlotsB.statusCode, 200, farSlotsB.body);

		// Slot duration 60 minutes applied on ORG_A
		const nearDate = addDaysYmd(2);
		const nearSlotsA = await app.inject({
			method: "GET",
			url: `/api/public/booking/${ORG_A}/slots?date=${nearDate}`,
		});
		assert.equal(nearSlotsA.statusCode, 200, nearSlotsA.body);
		const firstSlot = (nearSlotsA.json() as Array<{ startsAt: string; endsAt: string }>)[0];
		assert.ok(firstSlot);
		assert.equal((Date.parse(firstSlot.endsAt) - Date.parse(firstSlot.startsAt)) / 60_000, 60);

		// Disallowed service category on ORG_A -> 403
		const badCatSlots = await app.inject({
			method: "GET",
			url: `/api/public/booking/${ORG_A}/slots?date=${nearDate}&serviceCategory=surgery`,
		});
		assert.equal(badCatSlots.statusCode, 403, badCatSlots.body);
		assert.equal(badCatSlots.json().error, "ServiceCategoryNotAllowed");

		// onlyDoctorsWithActiveShifts excludes DOCTOR_OFF_A
		const doctorsRes = await app.inject({
			method: "GET",
			url: `/api/public/booking/${ORG_A}/doctors`,
		});
		assert.equal(doctorsRes.statusCode, 200, doctorsRes.body);
		const doctorIds = (doctorsRes.json() as Array<{ id: string }>).map((d) => d.id);
		assert.ok(doctorIds.includes(DOCTOR_A));
		assert.equal(doctorIds.includes(DOCTOR_OFF_A), false);

		// Honeypot trigger -> 400 SpamBlocked
		const slot = nextWeekdayIso(2, 3, 14);
		const spamRes = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_A}/book`,
			payload: {
				doctorId: DOCTOR_A,
				startsAt: slot.startsAt,
				endsAt: slot.endsAt,
				patientName: "Спам Бот",
				patientPhone: "+79991112233",
				website: "https://spam.example.com",
			},
		});
		assert.equal(spamRes.statusCode, 400, spamRes.body);
		assert.equal(spamRes.json().error, "SpamBlocked");

		// Missing OTP when requirePhoneOtp=true -> 400
		const noOtpRes = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_A}/book`,
			payload: {
				doctorId: DOCTOR_A,
				startsAt: slot.startsAt,
				endsAt: slot.endsAt,
				patientName: "Без Кода",
				patientPhone: "+79991112234",
			},
		});
		assert.equal(noOtpRes.statusCode, 400, noOtpRes.body);

		// Disable OTP temporarily to verify maxActiveBookingsPerPhone=1 blocks second booking (429)
		await app.inject({
			method: "PUT",
			url: "/api/settings/v2/batch",
			headers: makeStaffHeaders(ORG_A, OWNER_A, "owner"),
			payload: {
				items: [
					{ scopeType: "org", scopeId: ORG_A, key: PUBLIC_BOOKING_SETTING_KEYS.requirePhoneOtp, value: false },
				],
			},
		});
		const maxLimitRes = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_A}/book`,
			payload: {
				doctorId: DOCTOR_A,
				startsAt: slot.startsAt,
				endsAt: slot.endsAt,
				patientName: "Лимитированный Пациент",
				patientPhone: "+79995550011",
			},
		});
		assert.equal(maxLimitRes.statusCode, 429, maxLimitRes.body);
		assert.equal(maxLimitRes.json().error, "MaxActiveBookingsExceeded");

		// minHoursBeforeAppointment=4 blocks booking 1 hour ahead (400 BookingTooSoon)
		const soonStart = new Date(Date.now() + 60 * 60_000);
		const soonEnd = new Date(soonStart.getTime() + 30 * 60_000);
		const tooSoonRes = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_A}/book`,
			payload: {
				doctorId: DOCTOR_A,
				startsAt: soonStart.toISOString(),
				endsAt: soonEnd.toISOString(),
				patientName: "Срочный Пациент",
				patientPhone: "+79991112255",
			},
		});
		assert.equal(tooSoonRes.statusCode, 400, tooSoonRes.body);
		assert.equal(tooSoonRes.json().error, "BookingTooSoon");

		// Verify rows really persisted in clinic_settings_v2
		const savedRows = await withFixtureTenant(ORG_A, async (tx) =>
			tx
				.select({ key: clinicSettingsV2.settingKey })
				.from(clinicSettingsV2)
				.where(eq(clinicSettingsV2.organizationId, ORG_A)),
		);
		assert.ok(savedRows.some((r) => r.key === PUBLIC_BOOKING_SETTING_KEYS.bookingHorizonDays));
	});

	it("4. POST /api/templates denies non-clinical administrator (403) and allows doctor (201)", async () => {
		assert.ok(dbAvailable, "DB unavailable");
		const adminRes = await app.inject({
			method: "POST",
			url: "/api/templates",
			headers: makeStaffHeaders(ORG_A, ADMIN_A, "administrator"),
			payload: { title: "Шаблон от администратора" },
		});
		assert.equal(adminRes.statusCode, 403, adminRes.body);

		const doctorRes = await app.inject({
			method: "POST",
			url: "/api/templates",
			headers: makeStaffHeaders(ORG_A, DOCTOR_A, "doctor"),
			payload: {
				title: "Протокол осмотра врача",
				specialty: "therapist",
			},
		});
		assert.equal(doctorRes.statusCode, 201, doctorRes.body);
		const createdId = (doctorRes.json() as { template?: { id?: string } }).template?.id;
		assert.ok(createdId);

		const ownerRes = await app.inject({
			method: "POST",
			url: "/api/templates",
			headers: makeStaffHeaders(ORG_A, OWNER_A, "owner"),
			payload: {
				title: "Протокол владельца-врача",
				specialty: "universal",
			},
		});
		assert.equal(ownerRes.statusCode, 201, ownerRes.body);

		const unauthRes = await app.inject({
			method: "POST",
			url: "/api/templates",
			payload: { title: "Без токена" },
		});
		assert.ok(unauthRes.statusCode === 401 || unauthRes.statusCode === 403, unauthRes.body);

		const getDoctorRes = await app.inject({
			method: "GET",
			url: "/api/templates",
			headers: makeStaffHeaders(ORG_A, DOCTOR_A, "doctor"),
		});
		assert.equal(getDoctorRes.statusCode, 200, getDoctorRes.body);

		const persisted = await withFixtureTenant(ORG_A, async (tx) =>
			tx
				.select({ id: protocolTemplates.id })
				.from(protocolTemplates)
				.where(eq(protocolTemplates.id, createdId)),
		);
		assert.equal(persisted.length, 1);
	});
});
