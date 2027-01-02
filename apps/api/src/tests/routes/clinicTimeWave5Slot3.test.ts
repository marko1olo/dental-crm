import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	getClinicDayBoundsUtc,
	getClinicWallClockParts,
	formatInClinicTz,
} from "@dental/shared/time/clinicTime";
import { resolveAiDiagnosticsRangeStartUtc } from "../../routes/analytics/diagnocatRoutes.js";
import { isPatientAdultInClinicTz } from "../../routes/family/familyGroupWriteRoutes.js";

describe("Slot 3 Wave 5: clinicTime boundary accuracy across MSK / Vladivostok / UTC", () => {
	const nyEveLateUtc = new Date("2026-12-31T21:30:00.000Z");

	it("resolveAiDiagnosticsRangeStartUtc computes today, week, month, quarter, and year in clinic timezone", () => {
		// At 2026-12-31T21:30:00Z:
		// - Europe/Moscow (UTC+3) is 2027-01-01 00:30 (Friday)
		// - Asia/Vladivostok (UTC+10) is 2027-01-01 07:30 (Friday)
		// - UTC is 2026-12-31 21:30 (Thursday)
		assert.equal(
			resolveAiDiagnosticsRangeStartUtc("today", "Europe/Moscow", nyEveLateUtc)?.toISOString(),
			"2026-12-31T21:00:00.000Z",
		);
		assert.equal(
			resolveAiDiagnosticsRangeStartUtc("today", "Asia/Vladivostok", nyEveLateUtc)?.toISOString(),
			"2026-12-31T14:00:00.000Z",
		);
		assert.equal(
			resolveAiDiagnosticsRangeStartUtc("today", "UTC", nyEveLateUtc)?.toISOString(),
			"2026-12-31T00:00:00.000Z",
		);

		assert.equal(
			resolveAiDiagnosticsRangeStartUtc("month", "Europe/Moscow", nyEveLateUtc)?.toISOString(),
			"2026-12-31T21:00:00.000Z",
		);
		assert.equal(
			resolveAiDiagnosticsRangeStartUtc("month", "UTC", nyEveLateUtc)?.toISOString(),
			"2026-12-01T00:00:00.000Z",
		);

		assert.equal(
			resolveAiDiagnosticsRangeStartUtc("quarter", "Europe/Moscow", nyEveLateUtc)?.toISOString(),
			"2026-12-31T21:00:00.000Z",
		);
		assert.equal(
			resolveAiDiagnosticsRangeStartUtc("quarter", "UTC", nyEveLateUtc)?.toISOString(),
			"2026-10-01T00:00:00.000Z",
		);

		assert.equal(
			resolveAiDiagnosticsRangeStartUtc("year", "Europe/Moscow", nyEveLateUtc)?.toISOString(),
			"2026-12-31T21:00:00.000Z",
		);
		assert.equal(
			resolveAiDiagnosticsRangeStartUtc("year", "Asia/Vladivostok", nyEveLateUtc)?.toISOString(),
			"2026-12-31T14:00:00.000Z",
		);
		assert.equal(
			resolveAiDiagnosticsRangeStartUtc("year", "UTC", nyEveLateUtc)?.toISOString(),
			"2026-01-01T00:00:00.000Z",
		);

		// Week starts Monday 2026-12-28 in all three zones for this instant
		assert.equal(
			resolveAiDiagnosticsRangeStartUtc("week", "Europe/Moscow", nyEveLateUtc)?.toISOString(),
			"2026-12-27T21:00:00.000Z",
		);
		assert.equal(
			resolveAiDiagnosticsRangeStartUtc("week", "UTC", nyEveLateUtc)?.toISOString(),
			"2026-12-28T00:00:00.000Z",
		);
		assert.equal(resolveAiDiagnosticsRangeStartUtc(undefined, "Europe/Moscow", nyEveLateUtc), undefined);
	});

	it("isPatientAdultInClinicTz evaluates 18th birthday rollover in clinic timezone", () => {
		// Born 2009-01-01: at 2026-12-31T21:30:00Z they are 18 in MSK/Vladivostok, still 17 in UTC
		assert.equal(isPatientAdultInClinicTz("2009-01-01", "Europe/Moscow", nyEveLateUtc), true);
		assert.equal(isPatientAdultInClinicTz("2009-01-01", "Asia/Vladivostok", nyEveLateUtc), true);
		assert.equal(isPatientAdultInClinicTz("2009-01-01", "UTC", nyEveLateUtc), false);

		// Born 2009-01-02: still 17 everywhere at 2026-12-31T21:30:00Z
		assert.equal(isPatientAdultInClinicTz("2009-01-02", "Europe/Moscow", nyEveLateUtc), false);
		assert.equal(isPatientAdultInClinicTz("2009-01-02", "Asia/Vladivostok", nyEveLateUtc), false);

		// Missing or invalid birthDate fails closed (never treated as adult)
		assert.equal(isPatientAdultInClinicTz(null, "Europe/Moscow", nyEveLateUtc), false);
		assert.equal(isPatientAdultInClinicTz("not-a-date", "Europe/Moscow", nyEveLateUtc), false);
		assert.equal(isPatientAdultInClinicTz("2000-02-30", "Europe/Moscow", nyEveLateUtc), false);
	});

	it("getClinicWallClockParts and formatInClinicTz roll over year/date for taxYear, invoice dates, and lab codes", () => {
		assert.equal(getClinicWallClockParts(nyEveLateUtc, "Europe/Moscow").year, 2027);
		assert.equal(getClinicWallClockParts(nyEveLateUtc, "Asia/Vladivostok").year, 2027);
		assert.equal(getClinicWallClockParts(nyEveLateUtc, "UTC").year, 2026);
		assert.equal(formatInClinicTz(nyEveLateUtc, "Europe/Moscow", "DD.MM.YYYY"), "01.01.2027");
		assert.equal(formatInClinicTz(nyEveLateUtc, "UTC", "DD.MM.YYYY"), "31.12.2026");

		// DST-safe period start boundary check
		const mskDay = getClinicDayBoundsUtc("2027-01-01", "Europe/Moscow");
		assert.equal(mskDay.startUtc.toISOString(), "2026-12-31T21:00:00.000Z");
		assert.equal(mskDay.endUtc.toISOString(), "2027-01-01T21:00:00.000Z");
	});
});
