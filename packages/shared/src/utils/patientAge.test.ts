import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calculateAge, calculatePatientAgeInTimeZone } from "./patientAge.js";

describe("calculateAge & calculatePatientAgeInTimeZone (SSOT in packages/shared/src/utils/patientAge.ts)", () => {
	it("computes exact full years before, on, and after birthday in the reference year", () => {
		const ref = new Date(2026, 5, 15); // 2026-06-15 local
		assert.equal(calculateAge("2000-06-14T00:00:00", ref), 26);
		assert.equal(calculateAge("2000-06-15T00:00:00", ref), 26);
		assert.equal(calculateAge("2000-06-16T00:00:00", ref), 25);
		assert.equal(calculateAge("2020-07-01T00:00:00", ref), 5);
		assert.equal(calculateAge("2020-05-01T00:00:00", ref), 6);
		assert.equal(calculateAge("15.06.2000", ref), 26);
	});

	it("handles midnight birthday rollover accurately across RF clinic IANA timezones", () => {
		// 2026-12-24T19:30:00Z -> 2026-12-24 22:30 MSK, 2026-12-25 02:30 OVB, 2026-12-25 05:30 VVO
		const dec24Utc = new Date("2026-12-24T19:30:00.000Z");
		assert.equal(calculatePatientAgeInTimeZone("1990-12-25", dec24Utc, "Europe/Moscow"), 35);
		assert.equal(calculatePatientAgeInTimeZone("1990-12-25", dec24Utc, "Asia/Novosibirsk"), 36);
		assert.equal(calculatePatientAgeInTimeZone("1990-12-25", dec24Utc, "Asia/Vladivostok"), 36);
		assert.equal(calculateAge("1990-12-25", dec24Utc, "Asia/Novosibirsk"), 36);
	});

	it("rejects impossible calendar dates and returns null/0 safely for malformed and future birth dates", () => {
		const ref = new Date(2026, 5, 15);
		assert.equal(calculatePatientAgeInTimeZone("1990-99-99", ref, "Europe/Moscow"), null);
		assert.equal(calculatePatientAgeInTimeZone("2025-02-29", ref, "Europe/Moscow"), null);
		assert.equal(calculatePatientAgeInTimeZone(undefined, ref), null);
		assert.equal(calculatePatientAgeInTimeZone(null, ref), null);
		assert.equal(calculatePatientAgeInTimeZone("", ref), null);
		assert.equal(calculatePatientAgeInTimeZone("2030-01-01", ref), null);

		assert.equal(calculateAge(undefined, ref), 0);
		assert.equal(calculateAge(null, ref), 0);
		assert.equal(calculateAge("", ref), 0);
		assert.equal(calculateAge("not-a-date", ref), 0);
		assert.equal(calculateAge("1990-99-99", ref), 0);
		assert.equal(calculateAge("2030-01-01T00:00:00", ref), 0);
		assert.equal(calculateAge("2000-01-01T00:00:00", new Date("invalid")), 0);
	});
});
