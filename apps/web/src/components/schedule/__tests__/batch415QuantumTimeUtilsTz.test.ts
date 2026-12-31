/**
 * batch415QuantumTimeUtilsTz.test.ts
 *
 * Regression & mutation-hardened unit tests for Batch415 P1 fixes in:
 * - `quantumTimeUtils.ts` (full-day [0, 1440] default, optional workday bounds, Intl clinicTimezone parsing)
 * - `quantumIndexBuilder.ts` (zero `iso.slice(0, 16)` fallback, 3 timezones + midnight rollover)
 * - `quantumCollisionChecker.ts` (timezone-aware `startsAt` lookup)
 * - `scheduleQuantumEngine.ts` (evening/24h `findQuantumFreeWindow` + explicit workday bounds)
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Appointment } from "@dental/shared";
import type { ChairMaintenanceBlock } from "../../../utils/scheduleCollisionUtils";
import {
	CLINIC_DAY_END_MINUTES,
	CLINIC_DAY_START_MINUTES,
	DAY_END_MINUTES,
	DAY_START_MINUTES,
	QUANTUM_MINUTES,
	formatMinutesToTime,
	parseTimeToMinutes,
	snapMinutesTo15Min,
	snapSlotHourTo15Min,
} from "../grid/quantumTimeUtils";
import { buildQuantumBuckets } from "../grid/quantumIndexBuilder";
import { checkQuantumQuanta } from "../grid/quantumCollisionChecker";
import {
	ScheduleQuantumCollisionIndex,
	findQuantumFreeWindow,
} from "../grid/scheduleQuantumEngine";

function makeAppt(overrides: Partial<Appointment> & { id: string; startsAt: string; endsAt: string }): Appointment {
	return {
		organizationId: "org-b415",
		patientId: "pat-b415",
		chairId: "chair-b415",
		doctorUserId: "doc-b415",
		status: "confirmed",
		reason: "Осмотр",
		comment: null,
		...overrides,
	};
}

describe("Batch415 — quantumTimeUtils & quantumIndexBuilder full-day bounds + 3 timezones", () => {
	it("1. snapMinutesTo15Min keeps 21:30, 22:00, and 22:30 distinct by default ([0, 1440])", () => {
		assert.equal(snapMinutesTo15Min(21 * 60 + 30), 1290);
		assert.equal(snapMinutesTo15Min(22 * 60), 1320);
		assert.equal(snapMinutesTo15Min(22 * 60 + 30), 1350);
		assert.notEqual(
			snapMinutesTo15Min(21 * 60 + 30),
			snapMinutesTo15Min(22 * 60),
			"21:30 and 22:00 must NEVER collapse into a false 20:45 collision",
		);
		assert.equal(snapMinutesTo15Min(23 * 60 + 55), DAY_END_MINUTES);
		assert.equal(snapMinutesTo15Min(25 * 60), DAY_END_MINUTES);
		assert.equal(snapMinutesTo15Min(-45), DAY_START_MINUTES);
		assert.equal(snapMinutesTo15Min(Number.NaN), CLINIC_DAY_START_MINUTES);
		assert.equal(snapSlotHourTo15Min("21:34"), "21:30");
		assert.equal(snapSlotHourTo15Min("21:56"), "22:00");
	});

	it("2. snapMinutesTo15Min applies optional workdayStartMinutes / workdayEndMinutes bounds", () => {
		const bounds = {
			workdayStartMinutes: 8 * 60,
			workdayEndMinutes: 21 * 60,
		};
		assert.equal(snapMinutesTo15Min(6 * 60, bounds), CLINIC_DAY_START_MINUTES);
		assert.equal(snapMinutesTo15Min(22 * 60, bounds), CLINIC_DAY_END_MINUTES - QUANTUM_MINUTES);
		assert.equal(snapMinutesTo15Min(21 * 60 + 30, { workdayStartMinutes: 7 * 60, workdayEndMinutes: 23 * 60 }), 1290);
		assert.equal(snapMinutesTo15Min(6 * 60, { workdayStartMinutes: 7 * 60 }), 420);
		assert.equal(snapMinutesTo15Min(22 * 60 + 30, { workdayEndMinutes: 23 * 60 }), 1350);
		// Inverted bounds collapse cleanly without returning impossible range
		assert.equal(snapMinutesTo15Min(600, { workdayStartMinutes: 1000, workdayEndMinutes: 900 }), 1000);
	});

	it("3. Evening clinic appointments 21:30–22:00 and 22:00–22:30 do NOT collide in ScheduleQuantumCollisionIndex", () => {
		const dateKey = "2026-08-25";
		const lateA = makeAppt({
			id: "late-a",
			chairId: "chair-1",
			doctorUserId: "doc-1",
			patientId: "p-1",
			startsAt: `${dateKey}T21:30:00+03:00`,
			endsAt: `${dateKey}T22:00:00+03:00`,
		});
		const lateB = makeAppt({
			id: "late-b",
			chairId: "chair-1",
			doctorUserId: "doc-1",
			patientId: "p-2",
			startsAt: `${dateKey}T22:00:00+03:00`,
			endsAt: `${dateKey}T22:30:00+03:00`,
		});
		const idx = new ScheduleQuantumCollisionIndex({
			dateKey,
			appointments: [lateA, lateB],
			timezone: "Europe/Moscow",
		});

		// Adjacent 22:00 slot for patient p-2 excluding late-b has NO collision
		const adj = idx.checkCollision({
			chairId: "chair-1",
			doctorUserId: "doc-1",
			patientId: "p-2",
			slotHour: "22:00",
			durationMinutes: 30,
			excludeAppointmentId: "late-b",
		});
		assert.equal(adj.hasCollision, false, "22:00 must not collide with 21:30–22:00");

		// 21:30 collides specifically with late-a, NOT late-b
		const hitA = idx.checkCollision({
			chairId: "chair-1",
			slotHour: "21:30",
			durationMinutes: 30,
		});
		assert.equal(hitA.hasCollision, true);
		assert.equal(hitA.conflictingEntity?.id, "late-a");

		// 22:00 collides specifically with late-b, NOT late-a
		const hitB = idx.checkCollision({
			chairId: "chair-1",
			slotHour: "22:00",
			durationMinutes: 30,
		});
		assert.equal(hitB.hasCollision, true);
		assert.equal(hitB.conflictingEntity?.id, "late-b");

		// Free slot search finds 22:30 for late-evening clinic (not null at 21:00!)
		const free = idx.findNextFreeSlot({
			chairId: "chair-1",
			preferredStartHour: "21:30",
			durationMinutes: 30,
		});
		assert.equal(free?.timeDisplay, "22:30");

		// Explicit workdayEndMinutes: 21:00 stops free slot search at 21:00
		const bounded = findQuantumFreeWindow(
			dateKey,
			(hour) => idx.checkCollision({ chairId: "chair-1", slotHour: hour, durationMinutes: 30 }),
			"21:00",
			30,
			"Europe/Moscow",
			{ workdayStartMinutes: 8 * 60, workdayEndMinutes: 21 * 60 },
		);
		assert.equal(bounded, null);
	});

	it("4. parseTimeToMinutes & buildQuantumBuckets convert UTC instants accurately across 3 timezones including midnight rollover", () => {
		const iso = "2026-08-25T20:30:00.000Z";
		// Europe/Moscow (+3): 2026-08-25 23:30
		assert.equal(parseTimeToMinutes(iso, "Europe/Moscow"), 23 * 60 + 30);
		// Europe/Samara (+4): 2026-08-26 00:30
		assert.equal(parseTimeToMinutes(iso, "Europe/Samara"), 30);
		// Asia/Vladivostok (+10): 2026-08-26 06:30
		assert.equal(parseTimeToMinutes(iso, "Asia/Vladivostok"), 6 * 60 + 30);
		// Explicit offset ISO converted to target clinic zone
		assert.equal(parseTimeToMinutes("2026-08-25T10:00:00+04:00", "Asia/Vladivostok"), 16 * 60);
		// Legacy HH:mm & HH:mm:ss & UTC Z without timezone
		assert.equal(parseTimeToMinutes("09:15:00"), 9 * 60 + 15);
		assert.equal(parseTimeToMinutes("2026-08-25T11:45:00.000Z"), 11 * 60 + 45);
		assert.equal(parseTimeToMinutes(null), CLINIC_DAY_START_MINUTES);
		assert.equal(parseTimeToMinutes("invalid"), CLINIC_DAY_START_MINUTES);
		assert.equal(formatMinutesToTime(23 * 60 + 30), "23:30");

		const appt = makeAppt({
			id: "mid-roll",
			chairId: "chair-tz",
			doctorUserId: "doc-tz",
			patientId: "pat-tz",
			startsAt: iso,
			endsAt: "2026-08-25T21:00:00.000Z",
		});

		const mskSameDay = buildQuantumBuckets("2026-08-25", "Europe/Moscow", { appointments: [appt] });
		assert.equal(mskSameDay.chairOccupancy.get("chair-tz")?.has(23 * 60 + 30), true);
		assert.equal(mskSameDay.chairOccupancy.get("chair-tz")?.has(20 * 60 + 30), false);

		const samaraSameDay = buildQuantumBuckets("2026-08-25", "Europe/Samara", { appointments: [appt] });
		assert.equal(samaraSameDay.chairOccupancy.get("chair-tz"), undefined, "20:30Z is already 2026-08-26 in Samara");
		const samaraNextDay = buildQuantumBuckets("2026-08-26", "Europe/Samara", { appointments: [appt] });
		assert.equal(samaraNextDay.chairOccupancy.get("chair-tz")?.has(30), true);

		const vladNextDay = buildQuantumBuckets("2026-08-26", "Asia/Vladivostok", { appointments: [appt] });
		assert.equal(vladNextDay.chairOccupancy.get("chair-tz")?.has(6 * 60 + 30), true);

		// Maintenance block also converts via Intl without iso.slice(0, 16)
		const maint: ChairMaintenanceBlock = {
			id: "maint-tz",
			chairId: "chair-m",
			startsAt: iso,
			endsAt: "2026-08-25T21:30:00.000Z",
			reason: "sanitation",
		};
		const vladMaint = buildQuantumBuckets("2026-08-26", "Asia/Vladivostok", {
			chairMaintenanceBlocks: [maint],
		});
		assert.equal(vladMaint.chairOccupancy.get("chair-m")?.has(6 * 60 + 30), true);
		assert.equal(vladMaint.chairOccupancy.get("chair-m")?.has(7 * 60 + 15), true);

		// checkQuantumQuanta converts startsAt using timezone when slotHour is omitted
		const check = checkQuantumQuanta(
			vladNextDay.chairOccupancy,
			vladNextDay.doctorOccupancy,
			vladNextDay.patientOccupancy,
			vladNextDay.inactiveChairIds,
			{
				chairId: "chair-tz",
				startsAt: iso,
				endsAt: "2026-08-25T21:00:00.000Z",
			},
			{ timezone: "Asia/Vladivostok" },
		);
		assert.equal(check.hasCollision, true);
		assert.equal(check.conflictingEntity?.id, "mid-roll");
	});
});
