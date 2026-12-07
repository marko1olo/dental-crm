import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { formatDateKeyInTimeZone } from "@dental/shared";
import { normalizeAppointmentFieldAliases, normalizeIsoDateTimeString } from "../../routes/appointments/appointmentsHelpers.js";
import { resolveScheduleDateBounds } from "../../routes/appointments/appointmentsQueryRoutes.js";
import { calculateNextDate, createInitialOrthoRecord } from "../../routes/orthodontics/helpers.js";
import { calculatePrescriptionValidityAndNumber } from "../../routes/prescriptions/prescriptionNumberHelper.js";
import { validateCdaParams } from "../../services/cda/validator.js";
import { getDefaultExpirationDate, normalizeDateToIso } from "../../services/inventory/fefo/dateUtils.js";
import { todayDateKeyInTimeZone } from "@dental/shared";
import { buildOfficialPepAttestationSvg } from "../../services/medlegal/signingEngine/signingEngine.js";

describe("Schedule Date Bounds in Clinic Timezone (Anti-Morning-Clipping)", () => {
	test("Asia/Vladivostok (UTC+10): morning appointment at 09:00 local time is within bounds", () => {
		const bounds = resolveScheduleDateBounds("2026-11-14", "Asia/Vladivostok");
		// 2026-11-14 00:00 Vladivostok = 2026-11-13 14:00:00.000 UTC
		assert.equal(bounds.dayStart.toISOString(), "2026-11-13T14:00:00.000Z");
		// 2026-11-14 23:59:59.999 Vladivostok = 2026-11-14 13:59:59.999 UTC
		assert.equal(bounds.dayEnd.toISOString(), "2026-11-14T13:59:59.999Z");

		// Morning appointment at 09:00 Vladivostok time = 2026-11-13 23:00:00 UTC
		const morningApptUtc = new Date("2026-11-13T23:00:00.000Z");
		assert.ok(morningApptUtc >= bounds.dayStart, "09:00 appt must be >= dayStart");
		assert.ok(morningApptUtc <= bounds.dayEnd, "09:00 appt must be <= dayEnd");
	});

	test("Europe/Samara (UTC+4): midnight and evening bounds", () => {
		const bounds = resolveScheduleDateBounds("2026-11-14", "Europe/Samara");
		// 2026-11-14 00:00 Samara = 2026-11-13 20:00:00.000 UTC
		assert.equal(bounds.dayStart.toISOString(), "2026-11-13T20:00:00.000Z");
		assert.equal(bounds.dayEnd.toISOString(), "2026-11-14T19:59:59.999Z");

		// Early appointment at 08:00 Samara time = 2026-11-14 04:00:00 UTC
		const earlyApptUtc = new Date("2026-11-14T04:00:00.000Z");
		assert.ok(earlyApptUtc >= bounds.dayStart);
		assert.ok(earlyApptUtc <= bounds.dayEnd);
	});

	test("Europe/Moscow (UTC+3): correctly resolves day bounds", () => {
		const bounds = resolveScheduleDateBounds("2026-11-14", "Europe/Moscow");
		assert.equal(bounds.dayStart.toISOString(), "2026-11-13T21:00:00.000Z");
		assert.equal(bounds.dayEnd.toISOString(), "2026-11-14T20:59:59.999Z");
	});

	test("Fallback on invalid timezone produces standard UTC bounds without crash", () => {
		const bounds = resolveScheduleDateBounds("2026-11-14", "Invalid/Timezone");
		assert.equal(bounds.dayStart.toISOString(), "2026-11-14T00:00:00.000Z");
		assert.equal(bounds.dayEnd.toISOString(), "2026-11-14T23:59:59.999Z");
	});

	test("normalizeAppointmentFieldAliases preserves clinic timezone offset (SEV-1 Fix)", () => {
		const rawBodyVladivostok: Record<string, unknown> = {
			startsAt: "2026-11-14T09:00:00",
			endsAt: "2026-11-14T10:00:00",
		};
		normalizeAppointmentFieldAliases(rawBodyVladivostok, "Asia/Vladivostok");
		assert.equal(rawBodyVladivostok.startsAt, "2026-11-14T09:00:00+10:00");
		assert.equal(rawBodyVladivostok.endsAt, "2026-11-14T10:00:00+10:00");

		const rawBodySamara: Record<string, unknown> = {
			startsAt: "2026-11-14T09:00:00",
			endsAt: "2026-11-14T10:00:00",
		};
		normalizeAppointmentFieldAliases(rawBodySamara, "Europe/Samara");
		assert.equal(rawBodySamara.startsAt, "2026-11-14T09:00:00+04:00");
		assert.equal(rawBodySamara.endsAt, "2026-11-14T10:00:00+04:00");
	});

	test("Russian midnight boundary (UTC+3..+12): prescription validity & number use clinic timezone, not UTC", () => {
		// 2026-12-31 21:30 UTC is already 2027-01-01 00:30 in Europe/Moscow (+03) and 06:30 in Asia/Vladivostok (+10)
		const newYearEveUtc = new Date("2026-12-31T21:30:00.000Z");
		const msk = calculatePrescriptionValidityAndNumber("form_107_1_u", "days_15", newYearEveUtc, "Europe/Moscow");
		assert.ok(msk.prescriptionNumber.includes("-2027-"), `Expected 2027 in Moscow, got ${msk.prescriptionNumber}`);
		assert.equal(formatDateKeyInTimeZone(msk.expiresAt, "UTC"), "2027-01-16");

		const utc = calculatePrescriptionValidityAndNumber("form_107_1_u", "days_15", newYearEveUtc, "UTC");
		assert.ok(utc.prescriptionNumber.includes("-2026-"), `Expected 2026 in UTC, got ${utc.prescriptionNumber}`);
		assert.equal(formatDateKeyInTimeZone(utc.expiresAt, "UTC"), "2027-01-15");
	});

	test("Calendar helpers across clinic timezones & leap years avoid toISOString().slice(0,10) drift", () => {
		const orthoRecord = createInitialOrthoRecord({ applianceCategory: "aligners", totalAligners: 12, timeZone: "Asia/Kamchatka" });
		assert.match(orthoRecord.startDate, /^\d{4}-\d{2}-\d{2}$/);
		const nextWeekKamchatka = calculateNextDate(7, "Asia/Kamchatka");
		assert.match(nextWeekKamchatka, /^\d{4}-\d{2}-\d{2}$/);
		assert.notEqual(nextWeekKamchatka, orthoRecord.startDate);

		assert.equal(normalizeDateToIso("2024-02-29"), "2024-02-29");
		assert.equal(normalizeDateToIso("2026-02-29"), null);
		assert.equal(normalizeDateToIso("29.02.2024"), "2024-02-29");
		assert.equal(normalizeDateToIso("31.04.2026"), null);
		assert.match(getDefaultExpirationDate(3, "Asia/Kamchatka"), /^\d{4}-\d{2}-\d{2}$/);

		const pepSvg = buildOfficialPepAttestationSvg({
			signerName: "Смирнова Е.В.",
			signedAtLabel: todayDateKeyInTimeZone("Asia/Vladivostok"),
			phoneMasked: "+***7788",
			legalSignatureClass: "pep_63fz_sms",
		});
		assert.match(pepSvg, /\d{4}-\d{2}-\d{2}/);

		const cdaRes = validateCdaParams({
			docKind: "108",
			documentId: "0192e2b0-8451-789a-bcde-000000000123",
			visitDate: new Date("2026-12-31T21:30:00.000Z"),
			patientBirthDate: new Date("2000-03-01T00:00:00.000Z"),
			patientName: { first: "Иван", last: "Иванов" },
			doctorName: { first: "Петр", last: "Петров" },
			clinicName: "Тест",
		});
		assert.equal(
			cdaRes.errors.some((issue) => issue.toLowerCase().includes("рождения") || issue.toLowerCase().includes("birth")),
			false,
			`Expected valid parsed patient.birthDate, got errors: ${JSON.stringify(cdaRes.errors)}`,
		);
	});
});
