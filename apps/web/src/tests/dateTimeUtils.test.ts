import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ClientLogEntry } from "@dental/shared/logging";
import { clientLogger } from "../services/logging/clientLogger";
import {
	currentLocalDateTimeInputValue as currentLocalDateTimeFromFacade,
	timeZoneDateParts as timeZoneDatePartsFromFacade,
	toDateTimeLocalValue as toDateTimeLocalFromFacade,
} from "../utils/dateUtils";
import {
	buildClinicProfileUpdatePayload,
	clinicProfileDraftFromProfile,
	emptyClinicProfileDraft,
} from "../utils/clinicProfileUtils";
import {
	addMinutesToClinicDateTimeLocal,
	calendarDayInTimeZone,
	currentLocalDateTimeInputValue,
	dateInputValuePlusDays,
	formatDateTime,
	formatShortDate,
	formatTime,
	fromDateTimeLocalValue,
	isDateInputValue,
	isDateTimeLocalInputValue,
	isoDateLabel,
	isValidDateParts,
	minutesLabel,
	normalizeClockTime,
	shiftCalendarDay,
	timeZoneDateParts,
	timeZoneOffsetMinutes,
	timeZoneOffsetSuffix,
	toDateInputValue,
	toDateTimeLocalValue,
	todayDateInputValue,
	validClockTime,
	weekdayFromDateInput,
} from "../utils/dateTimeUtils";

describe("dateTimeUtils - Single Source of Truth (SSOT)", () => {
	describe("dateUtils facade parity", () => {
		it("re-exports identical functions from dateUtils facade", () => {
			assert.strictEqual(
				currentLocalDateTimeFromFacade,
				currentLocalDateTimeInputValue,
				"currentLocalDateTimeInputValue must match SSOT",
			);
			assert.strictEqual(
				timeZoneDatePartsFromFacade,
				timeZoneDateParts,
				"timeZoneDateParts must match SSOT",
			);
			assert.strictEqual(
				toDateTimeLocalFromFacade,
				toDateTimeLocalValue,
				"toDateTimeLocalValue must match SSOT",
			);
		});
	});

	describe("currentLocalDateTimeInputValue", () => {
		it("returns a valid YYYY-MM-DDTHH:mm string matching local time", () => {
			const value = currentLocalDateTimeInputValue();
			assert.match(value, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
			assert.equal(value.length, 16);
		});
	});

	describe("timeZoneDateParts", () => {
		it("formats ISO date string into specified timezone", () => {
			// 2026-07-29T22:00:00Z -> Moscow (+3) is 2026-07-30T01:00
			const result = timeZoneDateParts(
				"2026-07-29T22:00:00Z",
				"Europe/Moscow",
			);
			assert.equal(result, "2026-07-30T01:00");
		});

		it("returns null for invalid date string", () => {
			assert.equal(timeZoneDateParts("invalid-date", "Europe/Moscow"), null);
		});

		it("returns null when timezone is missing or invalid", () => {
			assert.equal(timeZoneDateParts("2026-07-29T22:00:00Z", null), null);
			assert.equal(timeZoneDateParts("2026-07-29T22:00:00Z", undefined), null);
			assert.equal(timeZoneDateParts("2026-07-29T22:00:00Z", "Invalid/Tz"), null);
		});
	});

	describe("toDateTimeLocalValue", () => {
		it("returns empty string for empty, null, or undefined values", () => {
			assert.equal(toDateTimeLocalValue(null), "");
			assert.equal(toDateTimeLocalValue(undefined), "");
			assert.equal(toDateTimeLocalValue(""), "");
		});

		it("preserves already formatted datetime-local strings (YYYY-MM-DDTHH:mm)", () => {
			const formatted = "2026-08-15T14:30";
			assert.equal(toDateTimeLocalValue(formatted), formatted);
		});

		it("converts ISO UTC strings to target timezone when provided", () => {
			const iso = "2026-07-29T22:00:00Z";
			assert.equal(
				toDateTimeLocalValue(iso, "Europe/Moscow"),
				"2026-07-30T01:00",
			);
			assert.equal(
				toDateTimeLocalValue(iso, "Europe/Samara"),
				"2026-07-30T02:00",
			);
		});

		it("falls back to Europe/Moscow timezone conversion when timezone is omitted", () => {
			const iso = "2026-07-29T22:00:00Z";
			assert.equal(toDateTimeLocalValue(iso), "2026-07-30T01:00");
		});

		it("emits clientLogger.warn on invalid non-empty timezone in currentLocalDateTimeInputValue, toDateTimeLocalValue, and toDateInputValue", () => {
			const entries: ClientLogEntry[] = [];
			const unsub = clientLogger.subscribeLogs((entry) => {
				entries.push(entry);
			});
			try {
				assert.match(currentLocalDateTimeInputValue("Mars/Olympus"), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
				assert.equal(toDateTimeLocalValue("2026-07-29T22:00:00Z", "Mars/Olympus"), "2026-07-30T01:00");
				assert.equal(toDateInputValue("2026-07-29T22:00:00Z", "Mars/Olympus"), "2026-07-30");

				const warnMessages = entries
					.filter((e) => e.level === "WARN")
					.map((e) => e.message);
				assert.ok(warnMessages.some((m) => m.includes("currentLocalDateTimeInputValue")));
				assert.ok(warnMessages.some((m) => m.includes("toDateTimeLocalValue")));
				assert.ok(warnMessages.some((m) => m.includes("toDateInputValue")));
			} finally {
				unsub();
			}
		});
	});

	describe("formatting and validation helpers", () => {
		it("validClockTime validates HH:mm format strictly", () => {
			assert.equal(validClockTime("09:00"), true);
			assert.equal(validClockTime("23:59"), true);
			assert.equal(validClockTime("00:00"), true);
			assert.equal(validClockTime("24:00"), false);
			assert.equal(validClockTime("12:60"), false);
			assert.equal(validClockTime("9:00"), false);
		});

		it("normalizeClockTime returns fallback on invalid time", () => {
			assert.equal(normalizeClockTime("09:30", "10:00"), "09:30");
			assert.equal(normalizeClockTime("invalid", "10:00"), "10:00");
		});

		it("isoDateLabel formats YYYY-MM-DD to DD.MM.YYYY", () => {
			assert.equal(isoDateLabel("2026-05-24"), "24.05.2026");
			assert.equal(isoDateLabel(""), "");
			assert.equal(isoDateLabel(null), "");
		});

		it("minutesLabel formats durations nicely", () => {
			assert.equal(minutesLabel(30), "30 мин");
			assert.equal(minutesLabel(60), "1 ч");
			assert.equal(minutesLabel(90), "1 ч 30 мин");
		});

		it("isDateInputValue validates YYYY-MM-DD calendar dates", () => {
			assert.equal(isDateInputValue("2026-05-24"), true);
			assert.equal(isDateInputValue("2026-02-29"), false, "2026 is not leap");
			assert.equal(isDateInputValue("2028-02-29"), true, "2028 is leap");
			assert.equal(isDateInputValue("not-a-date"), false);
		});

		it("isDateTimeLocalInputValue validates YYYY-MM-DDTHH:mm timestamps", () => {
			assert.equal(isDateTimeLocalInputValue("2026-05-24T14:30"), true);
			assert.equal(isDateTimeLocalInputValue("2026-05-24T25:00"), false);
			assert.equal(isDateTimeLocalInputValue("2026-05-24T14:61"), false);
		});

		it("toDateInputValue converts both ISO and Russian dot-separated dates", () => {
			assert.equal(toDateInputValue("2026-05-24"), "2026-05-24");
			assert.equal(toDateInputValue("24.05.2026"), "2026-05-24");
			assert.equal(toDateInputValue(""), "");
		});

		it("fromDateTimeLocalValue converts datetime-local to ISO in timezone", () => {
			const dtLocal = "2026-07-30T01:00";
			const res = fromDateTimeLocalValue(dtLocal, "Europe/Moscow");
			assert.match(res, /^2026-07-30T01:00:00\+03:00$/);
		});

		it("addMinutesToClinicDateTimeLocal correctly shifts time in clinic timezone", () => {
			const dtLocal = "2026-07-30T01:00";
			const res = addMinutesToClinicDateTimeLocal(
				dtLocal,
				30,
				"Europe/Moscow",
			);
			assert.equal(res, "2026-07-30T01:30");
		});
	});

	describe("default clinic timezone is Europe/Moscow (midnight boundary parity)", () => {
		const MIDNIGHT_UTC_ISO = "2026-05-10T20:30:00.000Z";

		it("formatTime defaults to Europe/Moscow (23:30) and honors Vladivostok / Samara overrides", () => {
			assert.equal(formatTime(MIDNIGHT_UTC_ISO), "23:30");
			assert.equal(formatTime(MIDNIGHT_UTC_ISO, "Asia/Vladivostok"), "06:30");
			assert.equal(formatTime(MIDNIGHT_UTC_ISO, "Europe/Samara"), "00:30");
		});

		it("formatTime/formatDateTime/formatShortDate handle 21:30Z (day flip MSK+3) vs 22:30Z and invalid TZ safely without throwing", () => {
			assert.match(formatDateTime("2026-05-10T21:30:00.000Z", "Europe/Moscow"), /11\.05.*00:30/);
			assert.match(formatDateTime("2026-05-10T21:30:00.000Z", "Asia/Vladivostok"), /11\.05.*07:30/);
			assert.match(formatDateTime("2026-05-10T22:30:00.000Z", "Europe/Moscow"), /11\.05.*01:30/);
			assert.match(formatDateTime("2026-05-10T22:30:00.000Z", "Asia/Vladivostok"), /11\.05.*08:30/);
			assert.equal(formatShortDate("2026-05-10T20:30:00.000Z", "Mars/Olympus"), "10.05.26");
			assert.equal(formatTime("2026-05-10T20:30:00.000Z", "Mars/Olympus"), "23:30");
			assert.match(formatDateTime("2026-05-10T20:30:00.000Z", ""), /10\.05.*23:30/);
		});

		it("formatDateTime defaults to Europe/Moscow (10.05 23:30) and crosses day for Vladivostok / Samara", () => {
			assert.match(formatDateTime(MIDNIGHT_UTC_ISO), /10\.05.*23:30/);
			assert.match(formatDateTime(MIDNIGHT_UTC_ISO, "Asia/Vladivostok"), /11\.05.*06:30/);
			assert.match(formatDateTime(MIDNIGHT_UTC_ISO, "Europe/Samara"), /11\.05.*00:30/);
		});

		it("formatShortDate defaults to Europe/Moscow (10.05.26) and shifts to 11.05.26 in Vladivostok / Samara", () => {
			assert.equal(formatShortDate(MIDNIGHT_UTC_ISO), "10.05.26");
			assert.equal(formatShortDate(MIDNIGHT_UTC_ISO, "Asia/Vladivostok"), "11.05.26");
			assert.equal(formatShortDate(MIDNIGHT_UTC_ISO, "Europe/Samara"), "11.05.26");
		});

		it("clinicProfileUtils defaults blank or missing timezone to Europe/Moscow", () => {
			const draft = emptyClinicProfileDraft();
			assert.equal(draft.timezone, "Europe/Moscow");

			const fromEmptyTzProfile = clinicProfileDraftFromProfile({
				clinicName: "Клиника Тест",
				legalName: null,
				inn: null,
				kpp: null,
				ogrn: null,
				address: null,
				phone: null,
				email: null,
				website: null,
				medicalLicenseNumber: null,
				medicalLicenseIssuedAt: null,
				medicalLicenseIssuer: null,
				bankDetails: null,
				signatoryName: null,
				signatoryTitle: null,
				timezone: "   ",
				defaultVisitMinutes: 45,
				scheduleDefaults: {
					workdayStart: "09:00",
					workdayEnd: "18:00",
					workingDays: [1, 2, 3, 4, 5],
					appointmentBufferMinutes: 10,
				},
				egiszEnabled: false,
				egiszAutonomousMode: true,
			});
			assert.equal(fromEmptyTzProfile.timezone, "Europe/Moscow");

			const payload = buildClinicProfileUpdatePayload({
				...draft,
				clinicName: "Клиника Тест",
				timezone: "   ",
			});
			assert.equal(payload.timezone, "Europe/Moscow");
		});
	});
});
