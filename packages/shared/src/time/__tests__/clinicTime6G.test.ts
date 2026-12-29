import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	addCalendarMonthsInClinicTz,
	addCalendarMonthsYmd,
	assertValidIanaTimeZone,
	CIS_CLINIC_TIMEZONES,
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	formatInClinicTz,
	getClinicDayBoundsUtc,
	getClinicTodayYmd,
	getClinicWallClockParts,
	isQuietHoursInClinicTz,
	isValidIanaTimeZone,
} from "../clinicTime.js";

describe("W16 clinicTime.ts — IANA clinicTimezone SSOT (6G Behavioral Suite)", () => {
	test("1. Validates all 11 Russian timezones + Kazakhstan/Uzbekistan/CIS and rejects numeric offsets", () => {
		assert.equal(DEFAULT_CLINIC_TIMEZONE, "Europe/Moscow");
		assert.ok(CIS_CLINIC_TIMEZONES.length >= 13);

		for (const tz of CIS_CLINIC_TIMEZONES) {
			assert.equal(isValidIanaTimeZone(tz), true, `Expected valid IANA zone: ${tz}`);
			assert.equal(assertValidIanaTimeZone(tz), tz);
		}

		// Explicitly verify key required zones
		for (const required of [
			"Europe/Kaliningrad",
			"Europe/Moscow",
			"Asia/Vladivostok",
			"Asia/Kamchatka",
			"Asia/Almaty",
			"Asia/Tashkent",
		]) {
			assert.equal(isValidIanaTimeZone(required), true);
		}

		// Raw offsets & invalid identifiers MUST be rejected (MINE-03 / W16 rule)
		for (const invalid of [
			"",
			"   ",
			"+03:00",
			"+05:00",
			"-04:00",
			"UTC+3",
			"GMT+5",
			"MSK+2",
			"Moscow",
			"Asia/NonExistent_City",
		]) {
			assert.equal(
				isValidIanaTimeZone(invalid),
				false,
				`Expected invalid timezone rejected: ${invalid}`,
			);
			assert.throws(() => assertValidIanaTimeZone(invalid), RangeError);
		}
	});

	test("2. Cross-midnight split: 2026-12-10 00:30 Kamchatka (UTC+12) vs Moscow (UTC+3) vs Kaliningrad (UTC+2) vs Almaty (UTC+5)", () => {
		// 2026-12-09 12:30:00Z:
		// - Europe/Kaliningrad (UTC+2) => 2026-12-09 14:30
		// - Europe/Moscow      (UTC+3) => 2026-12-09 15:30
		// - Asia/Almaty        (UTC+5) => 2026-12-09 17:30
		// - Asia/Tashkent      (UTC+5) => 2026-12-09 17:30
		// - Asia/Kamchatka     (UTC+12)=> 2026-12-10 00:30
		const instant = new Date("2026-12-09T12:30:00.000Z");

		assert.equal(getClinicTodayYmd("Europe/Kaliningrad", instant), "2026-12-09");
		assert.equal(getClinicTodayYmd("Europe/Moscow", instant), "2026-12-09");
		assert.equal(getClinicTodayYmd("Asia/Almaty", instant), "2026-12-09");
		assert.equal(getClinicTodayYmd("Asia/Tashkent", instant), "2026-12-09");
		assert.equal(getClinicTodayYmd("Asia/Kamchatka", instant), "2026-12-10");

		assert.equal(
			formatInClinicTz(instant, "Europe/Kaliningrad", "DD.MM.YYYY HH:mm"),
			"09.12.2026 14:30",
		);
		assert.equal(
			formatInClinicTz(instant, "Europe/Moscow", "DD.MM.YYYY HH:mm"),
			"09.12.2026 15:30",
		);
		assert.equal(
			formatInClinicTz(instant, "Asia/Almaty", "YYYY-MM-DD HH:mm"),
			"2026-12-09 17:30",
		);
		assert.equal(
			formatInClinicTz(instant, "Asia/Kamchatka", "YYYY-MM-DD HH:mm"),
			"2026-12-10 00:30",
		);

		// Revenue day bounds for Kamchatka 2026-12-10 MUST include 2026-12-09T12:30:00Z
		// and 2026-12-09 MUST exclude it!
		const kamchatkaDec10 = getClinicDayBoundsUtc("2026-12-10", "Asia/Kamchatka");
		assert.equal(kamchatkaDec10.startUtc.toISOString(), "2026-12-09T12:00:00.000Z");
		assert.equal(kamchatkaDec10.endUtc.toISOString(), "2026-12-10T12:00:00.000Z");
		assert.ok(instant >= kamchatkaDec10.startUtc && instant < kamchatkaDec10.endUtc);

		const kamchatkaDec09 = getClinicDayBoundsUtc("2026-12-09", "Asia/Kamchatka");
		assert.equal(kamchatkaDec09.startUtc.toISOString(), "2026-12-08T12:00:00.000Z");
		assert.equal(kamchatkaDec09.endUtc.toISOString(), "2026-12-09T12:00:00.000Z");
		assert.equal(instant >= kamchatkaDec09.startUtc && instant < kamchatkaDec09.endUtc, false);

		// Almaty (UTC+5) bounds
		const almatyDec10 = getClinicDayBoundsUtc("2026-12-10", "Asia/Almaty");
		assert.equal(almatyDec10.startUtc.toISOString(), "2026-12-09T19:00:00.000Z");
		assert.equal(almatyDec10.endUtc.toISOString(), "2026-12-10T19:00:00.000Z");

		// Kaliningrad (UTC+2) bounds
		const kaliningradDec10 = getClinicDayBoundsUtc("2026-12-10", "Europe/Kaliningrad");
		assert.equal(kaliningradDec10.startUtc.toISOString(), "2026-12-09T22:00:00.000Z");
		assert.equal(kaliningradDec10.endUtc.toISOString(), "2026-12-10T22:00:00.000Z");
	});

	test("3. True DST handling: 23-hour spring-forward and 25-hour fall-back day lengths (never hardcoded 86_400_000ms)", () => {
		const HOUR_MS = 3_600_000;

		// Europe/Berlin 2026: DST starts 2026-03-29 (23h day), ends 2026-10-25 (25h day)
		const berlinSpring = getClinicDayBoundsUtc("2026-03-29", "Europe/Berlin");
		assert.equal(berlinSpring.startUtc.toISOString(), "2026-03-28T23:00:00.000Z");
		assert.equal(berlinSpring.endUtc.toISOString(), "2026-03-29T22:00:00.000Z");
		assert.equal(berlinSpring.endUtc.getTime() - berlinSpring.startUtc.getTime(), 23 * HOUR_MS);

		const berlinFall = getClinicDayBoundsUtc("2026-10-25", "Europe/Berlin");
		assert.equal(berlinFall.startUtc.toISOString(), "2026-10-24T22:00:00.000Z");
		assert.equal(berlinFall.endUtc.toISOString(), "2026-10-25T23:00:00.000Z");
		assert.equal(berlinFall.endUtc.getTime() - berlinFall.startUtc.getTime(), 25 * HOUR_MS);

		// America/New_York 2026: DST starts 2026-03-08 (23h), ends 2026-11-01 (25h)
		const nySpring = getClinicDayBoundsUtc("2026-03-08", "America/New_York");
		assert.equal(nySpring.endUtc.getTime() - nySpring.startUtc.getTime(), 23 * HOUR_MS);

		const nyFall = getClinicDayBoundsUtc("2026-11-01", "America/New_York");
		assert.equal(nyFall.endUtc.getTime() - nyFall.startUtc.getTime(), 25 * HOUR_MS);

		// Non-DST zones (Moscow, Almaty) remain strictly 24h on the same dates
		const moscowMar29 = getClinicDayBoundsUtc("2026-03-29", "Europe/Moscow");
		assert.equal(moscowMar29.endUtc.getTime() - moscowMar29.startUtc.getTime(), 24 * HOUR_MS);
	});

	test("4. Quiet Hours protection across timezones + exact boundary conditions", () => {
		// 13:00Z => Moscow 16:00 (daytime, NOT quiet), Almaty 18:00 (NOT quiet), Kamchatka 01:00 next day (QUIET!)
		const moscowAfternoon = new Date("2026-12-10T13:00:00.000Z");
		assert.equal(isQuietHoursInClinicTz(moscowAfternoon, "Europe/Moscow", 21, 9), false);
		assert.equal(isQuietHoursInClinicTz(moscowAfternoon, "Europe/Kaliningrad", 21, 9), false);
		assert.equal(isQuietHoursInClinicTz(moscowAfternoon, "Asia/Almaty", 21, 9), false);
		assert.equal(isQuietHoursInClinicTz(moscowAfternoon, "Asia/Kamchatka", 21, 9), true);

		// Exact boundary checks for Europe/Moscow (UTC+3):
		// 20:59 MSK = 17:59Z -> NOT quiet
		assert.equal(isQuietHoursInClinicTz("2026-12-10T17:59:59Z", "Europe/Moscow", 21, 9), false);
		// 21:00 MSK = 18:00Z -> QUIET
		assert.equal(isQuietHoursInClinicTz("2026-12-10T18:00:00Z", "Europe/Moscow", 21, 9), true);
		// 08:59 MSK = 05:59Z -> QUIET
		assert.equal(isQuietHoursInClinicTz("2026-12-10T05:59:59Z", "Europe/Moscow", 21, 9), true);
		// 09:00 MSK = 06:00Z -> NOT quiet
		assert.equal(isQuietHoursInClinicTz("2026-12-10T06:00:00Z", "Europe/Moscow", 21, 9), false);

		// Same-day quiet window [13, 15) in Almaty (UTC+5): 08:30Z = 13:30 Almaty -> true; 10:00Z = 15:00 Almaty -> false
		assert.equal(isQuietHoursInClinicTz("2026-12-10T08:30:00Z", "Asia/Almaty", 13, 15), true);
		assert.equal(isQuietHoursInClinicTz("2026-12-10T10:00:00Z", "Asia/Almaty", 13, 15), false);

		// Disabled quiet window (startHour === endHour) -> always false
		assert.equal(isQuietHoursInClinicTz("2026-12-10T23:00:00Z", "Europe/Moscow", 9, 9), false);

		// Invalid hour bounds must throw
		assert.throws(() => isQuietHoursInClinicTz(moscowAfternoon, "Europe/Moscow", 24, 9), RangeError);
		assert.throws(() => isQuietHoursInClinicTz(moscowAfternoon, "Europe/Moscow", 21, -1), RangeError);
	});

	test("5. Rejects non-existent calendar dates and formats all patterns cleanly", () => {
		assert.throws(() => getClinicDayBoundsUtc("2026-02-31", "Europe/Moscow"), RangeError);
		assert.throws(() => getClinicDayBoundsUtc("2026-13-01", "Europe/Moscow"), RangeError);
		assert.throws(() => getClinicDayBoundsUtc("15.05.2026", "Europe/Moscow"), RangeError);
		assert.throws(() => formatInClinicTz("not-a-date", "Europe/Moscow"), RangeError);

		const ts = new Date("2026-05-15T00:05:09.000Z");
		const wall = getClinicWallClockParts(ts, "Asia/Almaty");
		assert.deepEqual(wall, {
			year: 2026,
			month: 5,
			day: 15,
			hour: 5,
			minute: 5,
			second: 9,
			weekday: 5, // Friday
		});
		assert.equal(formatInClinicTz(ts, "Asia/Almaty", "YYYY-MM-DD"), "2026-05-15");
		assert.equal(formatInClinicTz(ts, "Asia/Almaty", "DD.MM.YYYY"), "15.05.2026");
		assert.equal(formatInClinicTz(ts, "Asia/Almaty", "HH:mm"), "05:05");
		assert.equal(formatInClinicTz(ts, "Asia/Almaty", "HH:mm:ss"), "05:05:09");
		assert.equal(formatInClinicTz(ts, "Asia/Almaty", "ISO_LOCAL"), "2026-05-15T05:05:09");
	});

	test("6. addCalendarMonthsYmd and addCalendarMonthsInClinicTz clamp month ends, leap years, negatives, and timezones", () => {
		assert.equal(addCalendarMonthsYmd("2026-01-31", 1), "2026-02-28");
		assert.equal(addCalendarMonthsYmd("2028-01-31", 1), "2028-02-29");
		assert.equal(addCalendarMonthsYmd("2027-09-30", 5), "2028-02-29");
		assert.equal(addCalendarMonthsYmd("2024-02-29", 12), "2025-02-28");
		assert.equal(addCalendarMonthsYmd("2024-02-29", 24), "2026-02-28");
		assert.equal(addCalendarMonthsYmd("2026-12-31", 2), "2027-02-28");
		assert.equal(addCalendarMonthsYmd("2026-03-31", -1), "2026-02-28");
		assert.equal(addCalendarMonthsYmd("2028-03-31", -1), "2028-02-29");
		assert.equal(addCalendarMonthsYmd("2026-01-31", 0), "2026-01-31");

		assert.throws(() => addCalendarMonthsYmd("2026-02-30", 1), RangeError);
		assert.throws(() => addCalendarMonthsYmd("2026-01-15", 1.5), RangeError);
		assert.throws(() => addCalendarMonthsYmd("2026-01-15", Number.NaN), RangeError);

		// Same UTC instant crosses midnight in Asia/Vladivostok (2027-01-01) vs Europe/Moscow (2026-12-31)
		const nyEve = "2026-12-31T14:30:00.000Z";
		const vvoNext = addCalendarMonthsInClinicTz(nyEve, 2, "Asia/Vladivostok");
		const mskNext = addCalendarMonthsInClinicTz(nyEve, 2, "Europe/Moscow");
		assert.equal(formatDateIsoInTimeZone(vvoNext, "Asia/Vladivostok"), "2027-03-01");
		assert.equal(formatDateIsoInTimeZone(mskNext, "Europe/Moscow"), "2027-02-28");

		// Day-of-month override clamped cleanly to Feb 29 (leap year) and Feb 28 (non-leap)
		const overrideLeap = addCalendarMonthsInClinicTz("2027-09-10T10:00:00.000Z", 5, "Europe/Moscow", 31);
		assert.equal(formatDateIsoInTimeZone(overrideLeap, "Europe/Moscow"), "2028-02-29");
		const overrideNonLeap = addCalendarMonthsInClinicTz("2026-01-10T10:00:00.000Z", 1, "Europe/Moscow", 31);
		assert.equal(formatDateIsoInTimeZone(overrideNonLeap, "Europe/Moscow"), "2026-02-28");

		// DST spring-forward day (23h day 2026-03-29 in Europe/Berlin): wall 23:30 clamps inside target day
		const dstShifted = addCalendarMonthsInClinicTz("2026-01-29T22:30:00.000Z", 2, "Europe/Berlin");
		assert.equal(formatDateIsoInTimeZone(dstShifted, "Europe/Berlin"), "2026-03-29");
	});
});
