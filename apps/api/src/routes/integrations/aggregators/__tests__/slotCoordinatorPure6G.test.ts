import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveValidIanaTimeZone } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import {
	defaultFallbackTimeZoneForChannel,
	escapeLikePattern,
	eventIdempKey,
	extractWorkingWindowForDay,
	formatBookingChannelLabel,
	toBigIntKopecks,
} from "../slotCoordinatorModules/slotCoordinatorHelpers.js";
import { computeAvailableSlotsForDoctor } from "../slotCoordinatorModules/slotWindowCalculator.pure.js";

describe("W23-B / H-17: Aggregator Slot Coordinator Pure Modules 6G", () => {
	it("extractWorkingWindowForDay resolves doctor schedule, clinic schedule, and weekend defaults", () => {
		const doctorHours = [
			{ weekday: 1, enabled: true, start: "08:30", end: "14:00" },
			{ weekday: 2, enabled: false, start: "09:00", end: "18:00" },
		];
		const clinicSchedule = {
			wed: { isWorking: true, startsAt: "10:00", endsAt: "19:30" },
			thu: { isWorking: false, startsAt: "09:00", endsAt: "20:00" },
		};

		assert.deepEqual(extractWorkingWindowForDay(doctorHours, clinicSchedule, 1), {
			enabled: true,
			startMin: 8 * 60 + 30,
			endMin: 14 * 60,
		});
		assert.deepEqual(extractWorkingWindowForDay(doctorHours, clinicSchedule, 2), {
			enabled: false,
			startMin: 0,
			endMin: 0,
		});
		assert.deepEqual(extractWorkingWindowForDay(doctorHours, clinicSchedule, 3), {
			enabled: true,
			startMin: 10 * 60,
			endMin: 19 * 60 + 30,
		});
		assert.deepEqual(extractWorkingWindowForDay(doctorHours, clinicSchedule, 4), {
			enabled: false,
			startMin: 0,
			endMin: 0,
		});
		assert.deepEqual(extractWorkingWindowForDay(null, null, 6), {
			enabled: true,
			startMin: 10 * 60,
			endMin: 18 * 60,
		});
		assert.deepEqual(extractWorkingWindowForDay(null, null, 7), {
			enabled: true,
			startMin: 10 * 60,
			endMin: 16 * 60,
		});
	});

	it("toBigIntKopecks, escapeLikePattern, eventIdempKey, and channel helpers preserve exact contracts", () => {
		assert.equal(toBigIntKopecks(150_000n, 90_000n), 150_000n);
		assert.equal(toBigIntKopecks(0, 120_000), 120_000n);
		assert.equal(toBigIntKopecks(null, -500), 0n);

		assert.equal(escapeLikePattern("100%_test\\id"), "100\\%\\_test\\\\id");
		assert.equal(defaultFallbackTimeZoneForChannel("idoctor_kz"), "Asia/Almaty");
		assert.equal(defaultFallbackTimeZoneForChannel("one_zero_three_by"), "Europe/Minsk");
		assert.equal(defaultFallbackTimeZoneForChannel("yandex_maps"), DEFAULT_CLINIC_TIMEZONE);
		assert.equal(
			resolveValidIanaTimeZone("Europe/Samara", defaultFallbackTimeZoneForChannel("yandex_maps")),
			"Europe/Samara",
		);
		assert.equal(
			resolveValidIanaTimeZone(undefined, defaultFallbackTimeZoneForChannel("yandex_maps")),
			"Europe/Moscow",
		);
		assert.equal(
			eventIdempKey("sberhealth", "ext-42", "booked"),
			"aggregator-evt:sberhealth:ext-42:booked",
		);
		assert.equal(formatBookingChannelLabel("yandex_maps"), "Яндекс Карты и Яндекс Медицина");
	});

	it("computeAvailableSlotsForDoctor excludes busy doctor intervals, locked chairs, and slots <= minFutureMs", () => {
		// 2026-05-11 is Monday (isoWeekday = 1) in Asia/Yekaterinburg (UTC+5)
		const tz = "Asia/Yekaterinburg";
		const doctor = {
			id: "doc-1",
			fullName: "Иванов Иван Иванович",
			specialties: ["orthopedist"],
			workingHours: [{ weekday: 1, enabled: true, start: "09:00", end: "11:00" }],
		};

		// 09:00 local = 04:00Z, 09:30 = 04:30Z, 10:00 = 05:00Z, 10:30 = 05:30Z
		// Set minFutureMs strictly equal to 09:00 local so 09:00 is excluded (<= minFutureMs)
		const minFutureMs = Date.parse("2026-05-11T04:00:00.000Z");

		const result = computeAvailableSlotsForDoctor({
			clinicId: "clinic-1",
			doctor,
			clinicSchedule: null,
			tz,
			effectiveStartYmd: "2026-05-11",
			effectiveEndYmd: "2026-05-11",
			durationMinutes: 30,
			minFutureMs,
			activeChairs: [
				{ id: "chair-1", name: "Кресло 1" },
				{ id: "chair-2", name: "Кресло 2" },
			],
			busyAppts: [
				{
					// Doctor busy at 09:30-10:00 local (04:30Z-05:00Z)
					doctorUserId: "doc-1",
					chairId: "chair-1",
					startsAt: new Date("2026-05-11T04:30:00.000Z"),
					endsAt: new Date("2026-05-11T05:00:00.000Z"),
				},
				{
					// Another doctor occupies chair-1 at 10:00-10:30 local
					doctorUserId: "doc-2",
					chairId: "chair-1",
					startsAt: new Date("2026-05-11T05:00:00.000Z"),
					endsAt: new Date("2026-05-11T05:30:00.000Z"),
				},
			],
			activeLeases: [
				{
					// Lease occupies chair-2 at 10:00-10:30 local -> both chairs busy at 10:00!
					doctorUserId: "doc-3",
					chairId: "chair-2",
					startsAt: new Date("2026-05-11T05:00:00.000Z"),
					endsAt: new Date("2026-05-11T05:30:00.000Z"),
				},
			],
			reservations: [],
			clinicalServices: [
				{
					title: "Консультация ортопеда",
					category: "consultation",
					specialty: "orthopedist",
					priceKopecks: 250_000n,
					basePriceKopecks: 200_000n,
				},
			],
			defaultConsultation: null,
		});

		assert.equal(result.serviceTitle, "Консультация ортопеда");
		assert.equal(result.servicePriceKopecks, "250000");
		assert.equal(result.specialty, "Стоматолог-ортопед");
		// Only 10:30-11:00 local (05:30Z-06:00Z) remains free
		assert.equal(result.availableSlotsCount, 1);
		assert.equal(result.slots[0]?.startsAt, "2026-05-11T05:30:00.000Z");
		assert.equal(result.slots[0]?.endsAt, "2026-05-11T06:00:00.000Z");
		assert.equal(result.slots[0]?.clinicTimeZone, tz);
	});
});
