import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	getClinicTodayYmd,
} from "../clinicTime.js";

/**
 * S17-03 acceptance: boundary tests for the SSOT date formatter that replaces
 * the legacy UTC slice of `toISOString()` (first 10 chars).
 *
 * Moscow is UTC+3 year-round (no DST since 2014): the UTC slice reports the
 * previous calendar day for instants between 21:00 UTC and 24:00 UTC.
 */
describe("S17-03 formatDateIsoInTimeZone — clinic-day boundaries vs legacy UTC slice", () => {
	test("1. Night admission 22:00Z rolls to the NEXT clinic day in Moscow (legacy slice would not)", () => {
		const instant = new Date("2026-01-01T22:00:00Z");
		// Legacy behavior (UTC slice) returned "2026-01-01" — the audit finding.
		assert.equal(instant.toISOString().slice(0, 10), "2026-01-01");
		assert.equal(
			formatDateIsoInTimeZone(instant, DEFAULT_CLINIC_TIMEZONE),
			"2026-01-02",
		);
	});

	test("2. Exact 21:00Z boundary — 00:00 Moscow midnight starts the next clinic day", () => {
		assert.equal(
			formatDateIsoInTimeZone("2026-03-10T20:59:59Z", DEFAULT_CLINIC_TIMEZONE),
			"2026-03-10",
		);
		assert.equal(
			formatDateIsoInTimeZone("2026-03-10T21:00:00Z", DEFAULT_CLINIC_TIMEZONE),
			"2026-03-11",
		);
	});

	test("3. Daylight boundary — 15:00Z (18:00 MSK) is still the same clinic day", () => {
		assert.equal(
			formatDateIsoInTimeZone("2026-06-05T15:00:00Z", DEFAULT_CLINIC_TIMEZONE),
			"2026-06-05",
		);
		assert.equal(
			formatDateIsoInTimeZone("2026-06-05T20:59:59Z", DEFAULT_CLINIC_TIMEZONE),
			"2026-06-05",
		);
		assert.equal(
			formatDateIsoInTimeZone("2026-06-05T21:00:01Z", DEFAULT_CLINIC_TIMEZONE),
			"2026-06-06",
		);
	});

	test("4. Half-year symmetry — Moscow is UTC+3 in winter and summer alike (DST-free)", () => {
		for (const [utc, msk] of [
			["2026-01-15T12:00:00Z", "2026-01-15"],
			["2026-07-15T12:00:00Z", "2026-07-15"],
			["2026-01-15T23:30:00Z", "2026-01-16"],
			["2026-07-15T23:30:00Z", "2026-07-16"],
		] as const) {
			assert.equal(
				formatDateIsoInTimeZone(utc, DEFAULT_CLINIC_TIMEZONE),
				msk,
				`Expected ${utc} -> ${msk} (Europe/Moscow)`,
			);
		}
	});

	test("5. Leap year — Feb 29 exists and rolls into Mar 1 on the Moscow midnight boundary", () => {
		assert.equal(
			formatDateIsoInTimeZone("2024-02-29T12:00:00Z", DEFAULT_CLINIC_TIMEZONE),
			"2024-02-29",
		);
		assert.equal(
			formatDateIsoInTimeZone("2024-02-29T21:30:00Z", DEFAULT_CLINIC_TIMEZONE),
			"2024-03-01",
		);
		// Non-leap year: 2023-02-28 + one "MSK midnight crossing" lands on Mar 1.
		assert.equal(
			formatDateIsoInTimeZone("2023-02-28T21:30:00Z", DEFAULT_CLINIC_TIMEZONE),
			"2023-03-01",
		);
	});

	test("6. Non-default clinic zones shift the same instant to different clinic days", () => {
		// 2026-05-01T20:00:00Z = 2026-05-01 23:00 Moscow (UTC+3) = 2026-05-02 00:00 Samara (UTC+4)
		const instant = "2026-05-01T20:00:00Z";
		assert.equal(formatDateIsoInTimeZone(instant, "Europe/Moscow"), "2026-05-01");
		assert.equal(formatDateIsoInTimeZone(instant, "Europe/Samara"), "2026-05-02");
	});

	test("7. Defaults: no zone argument falls back to the SSOT DEFAULT_CLINIC_TIMEZONE", () => {
		const instant = "2026-01-01T22:00:00Z";
		assert.equal(
			formatDateIsoInTimeZone(instant),
			formatDateIsoInTimeZone(instant, "Europe/Moscow"),
		);
		assert.equal(getClinicTodayYmd("Europe/Moscow", new Date("2026-01-01T22:00:00Z")), "2026-01-02");
	});
});
