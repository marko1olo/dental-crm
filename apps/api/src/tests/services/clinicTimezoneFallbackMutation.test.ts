import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import type { Appointment } from "@dental/shared";
import {
	appointmentClinicDateKey,
	appointmentsShareClinicDate,
	validScheduleTimeZone,
} from "../../sampleData/scheduleTimeHelpers.js";
import { FALLBACK_COMMUNICATION_TIMEZONE } from "../../services/communications/dispatch/types.js";
import { currentMonthPeriod } from "../../services/reports/managerReports/periodBounds.js";
import { DEFAULT_CLINIC_TIME_ZONE } from "../../services/reports/managerReports/timezone.js";
import { resolveRuntimeAppVersion } from "../../services/lanMeshModules/lanMeshEnvelope.pure.js";

function makeAppt(id: string, startsAt: string, endsAt: string): Appointment {
	return {
		id,
		organizationId: "4a3420d1-6ffb-4459-bd8f-7f7087f5e191",
		patientId: "p-1",
		doctorUserId: "d-1",
		assistantUserId: null,
		chairId: "c-1",
		startsAt,
		endsAt,
		status: "planned",
		reason: "Осмотр",
		comment: null,
	};
}

describe("Clinic timezone SSOT fallback & 3-zone midnight mutation suite", () => {
	test("All API fallback constants align with @dental/shared DEFAULT_CLINIC_TIMEZONE (Europe/Moscow)", () => {
		assert.equal(DEFAULT_CLINIC_TIMEZONE, "Europe/Moscow");
		assert.equal(DEFAULT_CLINIC_TIME_ZONE, DEFAULT_CLINIC_TIMEZONE);
		assert.equal(FALLBACK_COMMUNICATION_TIMEZONE, DEFAULT_CLINIC_TIMEZONE);
		assert.equal(validScheduleTimeZone(undefined), "Europe/Moscow");
		assert.equal(validScheduleTimeZone(null), "Europe/Moscow");
		assert.equal(validScheduleTimeZone("Mars/Olympus"), "Europe/Moscow");
		assert.equal(validScheduleTimeZone("Europe/Samara"), "Europe/Samara");
		assert.equal(validScheduleTimeZone("Asia/Vladivostok"), "Asia/Vladivostok");
	});

	test("3 timezones (Moscow +3, Samara +4, Vladivostok +10) diverge across midnight 23:30 / 00:30", () => {
		// 2026-11-14T20:30:00Z = MSK 23:30 (14 Nov), Samara 00:30 (15 Nov), Vladivostok 06:30 (15 Nov)
		const lateMskUtc = "2026-11-14T20:30:00.000Z";
		assert.equal(appointmentClinicDateKey(lateMskUtc, "Europe/Moscow"), "2026-11-14");
		assert.equal(appointmentClinicDateKey(lateMskUtc, "Europe/Samara"), "2026-11-15");
		assert.equal(appointmentClinicDateKey(lateMskUtc, "Asia/Vladivostok"), "2026-11-15");

		// 2026-11-14T14:30:00Z = MSK 17:30 (14 Nov), Samara 18:30 (14 Nov), Vladivostok 00:30 (15 Nov)
		const lateVvoUtc = "2026-11-14T14:30:00.000Z";
		assert.equal(appointmentClinicDateKey(lateVvoUtc, "Europe/Moscow"), "2026-11-14");
		assert.equal(appointmentClinicDateKey(lateVvoUtc, "Europe/Samara"), "2026-11-14");
		assert.equal(appointmentClinicDateKey(lateVvoUtc, "Asia/Vladivostok"), "2026-11-15");

		// Two appointments at 14:30Z and 13:30Z share a day in Moscow/Samara, NOT in Vladivostok
		const left = makeAppt("a-1", "2026-11-14T13:30:00.000Z", "2026-11-14T14:00:00.000Z");
		const right = makeAppt("a-2", "2026-11-14T14:30:00.000Z", "2026-11-14T15:00:00.000Z");
		assert.equal(appointmentsShareClinicDate(left, right, "Europe/Moscow"), true);
		assert.equal(appointmentsShareClinicDate(left, right, "Europe/Samara"), true);
		assert.equal(appointmentsShareClinicDate(left, right, "Asia/Vladivostok"), false);
	});

	test("currentMonthPeriod resolves distinct month boundaries for Moscow, Samara, Vladivostok at month-end", () => {
		// 2026-07-31T20:30:00Z -> MSK July 31 23:30, Samara Aug 1 00:30, Vladivostok Aug 1 06:30
		const instant = new Date("2026-07-31T20:30:00.000Z");
		const msk = currentMonthPeriod(instant, "Europe/Moscow");
		const sam = currentMonthPeriod(instant, "Europe/Samara");
		const vvo = currentMonthPeriod(instant, "Asia/Vladivostok");

		assert.equal(msk.from.toISOString(), "2026-06-30T21:00:00.000Z");
		assert.equal(msk.to.toISOString(), "2026-07-31T20:59:59.999Z");

		assert.equal(sam.from.toISOString(), "2026-07-31T20:00:00.000Z");
		assert.equal(sam.to.toISOString(), "2026-08-31T19:59:59.999Z");

		assert.equal(vvo.from.toISOString(), "2026-07-31T14:00:00.000Z");
		assert.equal(vvo.to.toISOString(), "2026-08-31T13:59:59.999Z");
	});

	test("resolveRuntimeAppVersion reads package.json safely without crashing", () => {
		const version = resolveRuntimeAppVersion();
		assert.match(version, /^\d+\.\d+\.\d+/);
	});
});
