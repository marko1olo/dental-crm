import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { PUBLIC_BOOKING_SETTING_KEYS, shiftCalendarDay } from "@dental/shared";
import { formatDateIsoInTimeZone } from "@dental/shared/time/clinicTime";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	chairs,
	clinicSettingsV2,
	clinics,
	organizations,
	users,
} from "../../db/schema.js";
import { findNextOpenBookingDate } from "../../routes/publicBooking/bookingModules/publicBookingSlotEngine.js";
import { registerPublicBookingRoutes } from "../../routes/publicBooking/index.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "publicBookingNextOpenDate6G";
const ORG_SUN_CLOSED = fixtureUuid(NS, 1);
const CLINIC_SUN_CLOSED = fixtureUuid(NS, 2);
const CHAIR_SUN_CLOSED = fixtureUuid(NS, 3);
const DOC_SUN_CLOSED = fixtureUuid(NS, 4);

const ORG_HORIZON_1 = fixtureUuid(NS, 11);
const CLINIC_HORIZON_1 = fixtureUuid(NS, 12);
const CHAIR_HORIZON_1 = fixtureUuid(NS, 13);
const DOC_HORIZON_1 = fixtureUuid(NS, 14);

const ORG_VLAD = fixtureUuid(NS, 21);
const CLINIC_VLAD = fixtureUuid(NS, 22);
const CHAIR_VLAD = fixtureUuid(NS, 23);
const DOC_VLAD = fixtureUuid(NS, 24);

const ORG_MIN_HOURS = fixtureUuid(NS, 31);
const CLINIC_MIN_HOURS = fixtureUuid(NS, 32);
const CHAIR_MIN_HOURS = fixtureUuid(NS, 33);
const DOC_MIN_HOURS = fixtureUuid(NS, 34);

const ORG_ALL_CLOSED = fixtureUuid(NS, 41);
const CLINIC_ALL_CLOSED = fixtureUuid(NS, 42);
const CHAIR_ALL_CLOSED = fixtureUuid(NS, 43);
const DOC_ALL_CLOSED = fixtureUuid(NS, 44);

const ORG_DISABLED = fixtureUuid(NS, 51);
const CLINIC_DISABLED = fixtureUuid(NS, 52);

const ALL_ORGS = [
	ORG_SUN_CLOSED,
	ORG_HORIZON_1,
	ORG_VLAD,
	ORG_MIN_HOURS,
	ORG_ALL_CLOSED,
	ORG_DISABLED,
];

const MON_SAT_SCHEDULE = {
	monday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
	tuesday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
	wednesday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
	thursday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
	friday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
	saturday: { isWorking: true, startsAt: "09:00", endsAt: "18:00" },
	sunday: { isWorking: false, startsAt: "09:00", endsAt: "18:00" },
};

const TUE_SAT_ONLY_SCHEDULE = {
	...MON_SAT_SCHEDULE,
	monday: { isWorking: false, startsAt: "09:00", endsAt: "18:00" },
};

const ALL_CLOSED_SCHEDULE = {
	monday: { isWorking: false, startsAt: "09:00", endsAt: "18:00" },
	tuesday: { isWorking: false, startsAt: "09:00", endsAt: "18:00" },
	wednesday: { isWorking: false, startsAt: "09:00", endsAt: "18:00" },
	thursday: { isWorking: false, startsAt: "09:00", endsAt: "18:00" },
	friday: { isWorking: false, startsAt: "09:00", endsAt: "18:00" },
	saturday: { isWorking: false, startsAt: "09:00", endsAt: "18:00" },
	sunday: { isWorking: false, startsAt: "09:00", endsAt: "18:00" },
};

describe("GET /api/public/booking/next-open-date & timezone/horizon edges (6G)", () => {
	let app: FastifyInstance;
	let dbAvailable = true;

	before(async () => {
		try {
			await purgeFixtureOrganizations(ALL_ORGS);

			const seedClinic = async (params: {
				orgId: string;
				clinicId: string;
				chairId?: string;
				docId?: string;
				name: string;
				timezone: string;
				schedule: Record<string, unknown>;
				settings?: Array<{ key: string; value: unknown }>;
			}) => {
				await withFixtureTenant(params.orgId, async (tx) => {
					await tx.insert(organizations).values({
						id: params.orgId,
						name: params.name,
						clinicMode: "small_clinic",
						clinicSchedule: params.schedule,
					});
					await tx.insert(clinics).values({
						id: params.clinicId,
						organizationId: params.orgId,
						name: `${params.name} Филиал`,
						timezone: params.timezone,
					});
					if (params.chairId) {
						await tx.insert(chairs).values({
							id: params.chairId,
							organizationId: params.orgId,
							clinicId: params.clinicId,
							name: "Кресло 1",
							isActive: true,
						});
					}
					if (params.docId) {
						await tx.insert(users).values({
							id: params.docId,
							organizationId: params.orgId,
							fullName: "Тестовый Врач",
							role: "doctor",
							isActive: true,
							specialties: ["Терапевт"],
						});
					}
					if (params.settings && params.settings.length > 0) {
						await tx.insert(clinicSettingsV2).values(
							params.settings.map((s) => ({
								organizationId: params.orgId,
								scopeType: "org",
								scopeId: params.orgId,
								settingKey: s.key,
								valueJson: s.value,
								valueVersion: 1,
							})),
						);
					}
				});
			};

			await seedClinic({
				orgId: ORG_SUN_CLOSED,
				clinicId: CLINIC_SUN_CLOSED,
				chairId: CHAIR_SUN_CLOSED,
				docId: DOC_SUN_CLOSED,
				name: "Клиника Воскресенье Выходной",
				timezone: "Europe/Moscow",
				schedule: MON_SAT_SCHEDULE,
				settings: [
					{ key: PUBLIC_BOOKING_SETTING_KEYS.bookingHorizonDays, value: 14 },
					{ key: PUBLIC_BOOKING_SETTING_KEYS.allowedServicesMode, value: "consultations_only" },
				],
			});

			await seedClinic({
				orgId: ORG_HORIZON_1,
				clinicId: CLINIC_HORIZON_1,
				chairId: CHAIR_HORIZON_1,
				docId: DOC_HORIZON_1,
				name: "Клиника Горизонт 1",
				timezone: "Europe/Moscow",
				schedule: TUE_SAT_ONLY_SCHEDULE,
				settings: [
					{ key: PUBLIC_BOOKING_SETTING_KEYS.bookingHorizonDays, value: 1 },
				],
			});

			await seedClinic({
				orgId: ORG_VLAD,
				clinicId: CLINIC_VLAD,
				chairId: CHAIR_VLAD,
				docId: DOC_VLAD,
				name: "Клиника Владивосток",
				timezone: "Asia/Vladivostok",
				schedule: MON_SAT_SCHEDULE,
				settings: [
					{ key: PUBLIC_BOOKING_SETTING_KEYS.bookingHorizonDays, value: 14 },
				],
			});

			await seedClinic({
				orgId: ORG_MIN_HOURS,
				clinicId: CLINIC_MIN_HOURS,
				chairId: CHAIR_MIN_HOURS,
				docId: DOC_MIN_HOURS,
				name: "Клиника Запас Часов",
				timezone: "Europe/Moscow",
				schedule: MON_SAT_SCHEDULE,
				settings: [
					{ key: PUBLIC_BOOKING_SETTING_KEYS.bookingHorizonDays, value: 7 },
					{ key: PUBLIC_BOOKING_SETTING_KEYS.minHoursBeforeAppointment, value: 4 },
				],
			});

			await seedClinic({
				orgId: ORG_ALL_CLOSED,
				clinicId: CLINIC_ALL_CLOSED,
				chairId: CHAIR_ALL_CLOSED,
				docId: DOC_ALL_CLOSED,
				name: "Клиника Всегда Закрыта",
				timezone: "Europe/Moscow",
				schedule: ALL_CLOSED_SCHEDULE,
				settings: [
					{ key: PUBLIC_BOOKING_SETTING_KEYS.bookingHorizonDays, value: 90 },
				],
			});

			await seedClinic({
				orgId: ORG_DISABLED,
				clinicId: CLINIC_DISABLED,
				name: "Клиника Запись Выключена",
				timezone: "Europe/Moscow",
				schedule: MON_SAT_SCHEDULE,
				settings: [
					{ key: PUBLIC_BOOKING_SETTING_KEYS.onlineBookingEnabled, value: false },
				],
			});
		} catch (err) {
			if (!isDatabaseUnavailable(err)) throw err;
			dbAvailable = false;
		}

		app = createTenantTestApp();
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
			await purgeFixtureOrganizations(ALL_ORGS);
		}
		await app?.close();
	});

	it("1. returns next Monday in 1 HTTP 200 (0x 409) when queried on upcoming Sunday with zero PII, and clamps past fromDate to clinic today", async () => {
		assert.ok(dbAvailable, "PG18 unavailable");
		const todayMsk = formatDateIsoInTimeZone(new Date(), "Europe/Moscow");
		const [ty, tm, td] = todayMsk.split("-").map(Number);
		assert.ok(ty && tm && td);
		const dow = new Date(Date.UTC(ty, tm - 1, td)).getUTCDay();
		const daysToNextSunday = dow === 0 ? 7 : 7 - dow;
		const upcomingSunday = shiftCalendarDay(todayMsk, daysToNextSunday);
		const expectedMonday = shiftCalendarDay(upcomingSunday, 1);

		const res = await app.inject({
			method: "GET",
			url: `/api/public/booking/next-open-date?organizationId=${ORG_SUN_CLOSED}&fromDate=${upcomingSunday}`,
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = res.json() as Record<string, unknown>;
		assert.deepEqual(Object.keys(body).sort(), ["checkedDays", "nextOpenDate"]);
		assert.equal(body.nextOpenDate, expectedMonday);
		assert.equal(body.checkedDays, 2);

		// Verify production clamp is intact using explicit now injection (past date clamps to Sunday 2026-12-27 -> Monday 2026-12-28)
		const clampedPast = await withFixtureTenant(ORG_SUN_CLOSED, (tx) =>
			findNextOpenBookingDate(tx, {
				organizationId: ORG_SUN_CLOSED,
				fromDate: "2026-12-20",
				now: new Date("2026-12-27T07:00:00.000Z"),
			}),
		);
		assert.equal(clampedPast.success, true);
		if (clampedPast.success) {
			assert.equal(clampedPast.nextOpenDate, "2026-12-28");
			assert.equal(clampedPast.checkedDays, 2);
		}
	});

	it("2. returns { nextOpenDate: null, checkedDays } when horizon_days=1 and all days in horizon are closed", async () => {
		assert.ok(dbAvailable, "PG18 unavailable");
		const sundayMorning = new Date("2026-12-27T07:00:00.000Z");
		const res = await withFixtureTenant(ORG_HORIZON_1, (tx) =>
			findNextOpenBookingDate(tx, {
				organizationId: ORG_HORIZON_1,
				fromDate: "2026-12-27",
				now: sundayMorning,
			}),
		);
		assert.equal(res.success, true);
		if (res.success) {
			assert.equal(res.nextOpenDate, null);
			assert.equal(res.checkedDays, 2);
		}

		const beyondHorizon = await withFixtureTenant(ORG_HORIZON_1, (tx) =>
			findNextOpenBookingDate(tx, {
				organizationId: ORG_HORIZON_1,
				fromDate: "2026-12-30",
				now: sundayMorning,
			}),
		);
		assert.equal(beyondHorizon.success, true);
		if (beyondHorizon.success) {
			assert.equal(beyondHorizon.nextOpenDate, null);
			assert.equal(beyondHorizon.checkedDays, 0);
		}
	});

	it("3. computes today strictly in Asia/Vladivostok (UTC+10) around midnight, not UTC slice", async () => {
		assert.ok(dbAvailable, "PG18 unavailable");
		// 2026-12-26T15:30:00Z == 2026-12-27 01:30 Sunday in Asia/Vladivostok!
		const vladSundayNight = new Date("2026-12-26T15:30:00.000Z");
		const res = await withFixtureTenant(ORG_VLAD, (tx) =>
			findNextOpenBookingDate(tx, {
				organizationId: ORG_VLAD,
				fromDate: "2026-12-26", // stale UTC date must be clamped to Vladivostok Sunday 2026-12-27
				now: vladSundayNight,
			}),
		);
		assert.equal(res.success, true);
		if (res.success) {
			assert.equal(res.nextOpenDate, "2026-12-28");
			assert.equal(res.checkedDays, 2);
		}
	});

	it("4. respects min_hours_before_appointment and skips to next day when end of shift has no eligible slots", async () => {
		assert.ok(dbAvailable, "PG18 unavailable");
		// 2026-12-28T14:00:00Z == 17:00 Moscow on Monday (closes 18:00, minHours=4 -> earliest 21:00)
		const lateMonday = new Date("2026-12-28T14:00:00.000Z");
		const res = await withFixtureTenant(ORG_MIN_HOURS, (tx) =>
			findNextOpenBookingDate(tx, {
				organizationId: ORG_MIN_HOURS,
				fromDate: "2026-12-28",
				now: lateMonday,
			}),
		);
		assert.equal(res.success, true);
		if (res.success) {
			assert.equal(res.nextOpenDate, "2026-12-29");
			assert.equal(res.checkedDays, 2);
		}
	});

	it("5. caps scan at 90 days when clinic is closed every day", async () => {
		assert.ok(dbAvailable, "PG18 unavailable");
		const res = await withFixtureTenant(ORG_ALL_CLOSED, (tx) =>
			findNextOpenBookingDate(tx, {
				organizationId: ORG_ALL_CLOSED,
				fromDate: "2026-12-27",
				now: new Date("2026-12-27T07:00:00.000Z"),
			}),
		);
		assert.equal(res.success, true);
		if (res.success) {
			assert.equal(res.nextOpenDate, null);
			assert.equal(res.checkedDays, 90);
		}
	});

	it("6. rejects missing/invalid params, extra keys (.strict()), disabled booking, and disallowed category", async () => {
		assert.ok(dbAvailable, "PG18 unavailable");
		const missingOrg = await app.inject({
			method: "GET",
			url: "/api/public/booking/next-open-date",
		});
		assert.equal(missingOrg.statusCode, 404);

		const badDate = await app.inject({
			method: "GET",
			url: `/api/public/booking/next-open-date?organizationId=${ORG_SUN_CLOSED}&fromDate=27-12-2026`,
		});
		assert.equal(badDate.statusCode, 400);
		assert.equal(badDate.json().error, "BookingDateInvalid");

		const badDoc = await app.inject({
			method: "GET",
			url: `/api/public/booking/next-open-date?organizationId=${ORG_SUN_CLOSED}&doctorId=not-a-uuid`,
		});
		assert.equal(badDoc.statusCode, 400);
		assert.equal(badDoc.json().error, "DoctorIdInvalid");

		const extraParam = await app.inject({
			method: "GET",
			url: `/api/public/booking/next-open-date?organizationId=${ORG_SUN_CLOSED}&sneaky=1`,
		});
		assert.equal(extraParam.statusCode, 400);

		const unknownDoc = await app.inject({
			method: "GET",
			url: `/api/public/booking/next-open-date?organizationId=${ORG_SUN_CLOSED}&fromDate=2026-12-27&doctorId=01900000-0000-7000-8000-000000009999`,
		});
		assert.equal(unknownDoc.statusCode, 404);

		const disabledOrg = await app.inject({
			method: "GET",
			url: `/api/public/booking/next-open-date?organizationId=${ORG_DISABLED}&fromDate=2026-12-27`,
		});
		assert.equal(disabledOrg.statusCode, 403);
		assert.equal(disabledOrg.json().error, "OnlineBookingDisabled");

		const disallowedCat = await app.inject({
			method: "GET",
			url: `/api/public/booking/next-open-date?organizationId=${ORG_SUN_CLOSED}&fromDate=2026-12-27&serviceCategory=surgery`,
		});
		assert.equal(disallowedCat.statusCode, 403);
		assert.equal(disallowedCat.json().error, "ServiceCategoryNotAllowed");
	});

	it("7. handles New Year midnight boundary cleanly across Europe/Moscow, Europe/Samara, and Asia/Vladivostok", async () => {
		assert.ok(dbAvailable, "PG18 unavailable");
		// 2026-12-31T20:30:00Z -> Moscow (UTC+3): 2026-12-31 23:30 (Thu); Samara (UTC+4): 2027-01-01 00:30 (Fri); Vladivostok (UTC+10): 2027-01-01 06:30 (Fri)
		const nyInstant = new Date("2026-12-31T20:30:00.000Z");

		const cases: ReadonlyArray<{ tz: string; expectedDate: string; expectedChecked: number }> = [
			{ tz: "Europe/Moscow", expectedDate: "2027-01-01", expectedChecked: 2 }, // Thu 23:30 (no slots left) -> Fri 2027-01-01
			{ tz: "Europe/Samara", expectedDate: "2027-01-01", expectedChecked: 1 }, // Fri 00:30 -> Fri 2027-01-01
			{ tz: "Asia/Vladivostok", expectedDate: "2027-01-01", expectedChecked: 1 }, // Fri 06:30 -> Fri 2027-01-01
		];

		for (const c of cases) {
			await withFixtureTenant(ORG_VLAD, async (tx) => {
				await tx
					.update(clinics)
					.set({ timezone: c.tz })
					.where(eq(clinics.organizationId, ORG_VLAD));
				const res = await findNextOpenBookingDate(tx, {
					organizationId: ORG_VLAD,
					fromDate: "2026-12-31",
					now: nyInstant,
				});
				assert.equal(res.success, true, `Expected success for ${c.tz}`);
				if (res.success) {
					assert.equal(res.nextOpenDate, c.expectedDate, `Wrong nextOpenDate for ${c.tz}`);
					assert.equal(res.checkedDays, c.expectedChecked, `Wrong checkedDays for ${c.tz}`);
				}
			});
		}
		await withFixtureTenant(ORG_VLAD, async (tx) => {
			await tx
				.update(clinics)
				.set({ timezone: "Asia/Vladivostok" })
				.where(eq(clinics.organizationId, ORG_VLAD));
		});
	});
});
