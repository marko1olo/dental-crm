/**
 * packages/shared/src/tests/nightShiftClinicTimezone6G.test.ts
 *
 * 6G Behavioral SUT Tests for `calculateNightShiftMinutes`:
 * - Uses SSOT `getClinicWallClockParts(cursorMs, clinicTimezone)` instead of OS local `getHours()`.
 * - Exact ТК РФ ст. 96 / ст. 154 night window [22:00, 06:00) in clinic wall-clock timezone.
 * - Multi-timezone parity (Europe/Moscow UTC+3, UTC, Asia/Vladivostok UTC+10) + DST fall-back safety.
 * - Boundary minutes (21:59..22:01, 05:59..06:01), invalid inputs, and fallback to DEFAULT_CLINIC_TIMEZONE.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calculateNightShiftMinutes } from "../doctor-portal/shiftEngine/shiftTimeMath.js";

describe("calculateNightShiftMinutes — clinicTimezone SSOT (6G)", () => {
	it("computes exact night minutes for 19:00Z..23:00Z across Europe/Moscow, UTC, and Asia/Vladivostok", () => {
		const start = "2026-12-24T19:00:00.000Z";
		const end = "2026-12-24T23:00:00.000Z";

		// Europe/Moscow (UTC+3): 22:00..02:00 -> all 4 hours are night = 240 min
		assert.equal(calculateNightShiftMinutes(start, end, "Europe/Moscow"), 240);

		// UTC (UTC+0): 19:00..23:00 -> only 22:00..23:00 is night = 60 min
		assert.equal(calculateNightShiftMinutes(start, end, "UTC"), 60);

		// Asia/Vladivostok (UTC+10): 05:00..09:00 (Dec 25) -> only 05:00..06:00 is night, 06:00..09:00 is day = 60 min
		assert.equal(calculateNightShiftMinutes(start, end, "Asia/Vladivostok"), 60);
	});

	it("computes exact night minutes for 19:00Z..00:00Z (5h shift): 300m MSK, 120m UTC, 60m Vladivostok", () => {
		const start = "2026-12-24T19:00:00.000Z";
		const end = "2026-12-25T00:00:00.000Z";

		// Europe/Moscow (UTC+3): 22:00..03:00 -> 300 min
		assert.equal(calculateNightShiftMinutes(start, end, "Europe/Moscow"), 300);

		// UTC (UTC+0): 19:00..00:00 -> 22:00..00:00 = 120 min
		assert.equal(calculateNightShiftMinutes(start, end, "UTC"), 120);

		// Asia/Vladivostok (UTC+10): 05:00..10:00 -> 05:00..06:00 = 60 min
		assert.equal(calculateNightShiftMinutes(start, end, "Asia/Vladivostok"), 60);
	});

	it("falls back to DEFAULT_CLINIC_TIMEZONE (Europe/Moscow) when timezone is omitted or invalid", () => {
		const start = "2026-12-24T19:00:00.000Z";
		const end = "2026-12-24T23:00:00.000Z";

		assert.equal(calculateNightShiftMinutes(start, end), 240);
		assert.equal(calculateNightShiftMinutes(start, end, undefined), 240);
		assert.equal(calculateNightShiftMinutes(start, end, null), 240);
		assert.equal(calculateNightShiftMinutes(start, end, ""), 240);
		assert.equal(calculateNightShiftMinutes(start, end, "+05:00"), 240);
		assert.equal(calculateNightShiftMinutes(start, end, "Invalid/Zone"), 240);
	});

	it("enforces exact half-open [22:00, 06:00) boundaries (mutation killer for >=22 and <6)", () => {
		// 21:59..22:01 MSK (18:59Z..19:01Z): 21:59 is day, 22:00 is night -> exactly 1 min
		assert.equal(
			calculateNightShiftMinutes("2026-12-24T18:59:00.000Z", "2026-12-24T19:01:00.000Z", "Europe/Moscow"),
			1,
		);

		// 05:59..06:01 MSK (02:59Z..03:01Z): 05:59 is night, 06:00 is day -> exactly 1 min
		assert.equal(
			calculateNightShiftMinutes("2026-12-25T02:59:00.000Z", "2026-12-25T03:01:00.000Z", "Europe/Moscow"),
			1,
		);

		// Asia/Vladivostok (UTC+10): 21:59..22:01 VLAT (11:59Z..12:01Z) and 05:59..06:01 VLAT (19:59Z..20:01Z)
		assert.equal(
			calculateNightShiftMinutes("2026-12-24T11:59:00.000Z", "2026-12-24T12:01:00.000Z", "Asia/Vladivostok"),
			1,
		);
		assert.equal(
			calculateNightShiftMinutes("2026-12-24T19:59:00.000Z", "2026-12-24T20:01:00.000Z", "Asia/Vladivostok"),
			1,
		);

		// Pure daytime shift 06:00..22:00 MSK (03:00Z..19:00Z) -> 0 night minutes
		assert.equal(
			calculateNightShiftMinutes("2026-12-24T03:00:00.000Z", "2026-12-24T19:00:00.000Z", "Europe/Moscow"),
			0,
		);

		// Exact full 24h duty -> exactly 8 night hours = 480 min
		assert.equal(
			calculateNightShiftMinutes("2026-12-24T06:00:00.000Z", "2026-12-25T06:00:00.000Z", "Asia/Vladivostok"),
			480,
		);
	});

	it("handles DST fall-back repeated night hour without epoch drift (America/New_York)", () => {
		// 2026-11-01 05:00Z..07:00Z in America/New_York spans 01:00 EDT -> 01:00 EST -> 02:00 EST (2 actual hours)
		assert.equal(
			calculateNightShiftMinutes("2026-11-01T05:00:00.000Z", "2026-11-01T07:00:00.000Z", "America/New_York"),
			120,
		);
	});

	it("returns 0 for invalid, equal, or reversed timestamps", () => {
		assert.equal(calculateNightShiftMinutes("invalid", "2026-12-24T23:00:00.000Z", "UTC"), 0);
		assert.equal(calculateNightShiftMinutes("2026-12-24T19:00:00.000Z", "bad", "UTC"), 0);
		assert.equal(calculateNightShiftMinutes("2026-12-24T22:00:00.000Z", "2026-12-24T22:00:00.000Z", "UTC"), 0);
		assert.equal(calculateNightShiftMinutes("2026-12-24T23:00:00.000Z", "2026-12-24T22:00:00.000Z", "UTC"), 0);
	});
});
