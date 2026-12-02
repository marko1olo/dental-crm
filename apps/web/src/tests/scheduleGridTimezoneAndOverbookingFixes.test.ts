import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { updateAppointmentSchema, type Appointment } from "@dental/shared";
import {
	buildDoctorSlotAppointmentsMap,
	safeBuildSlotIso,
} from "../components/schedule/grid/gridSlotMath";
import { toDateTimeLocalValue, fromDateTimeLocalValue } from "../utils/dateTimeUtils";

describe("Schedule Grid Timezone & Collision Invariants (Red Team Fixer)", () => {
	it("1. safeBuildSlotIso with Europe/Moscow timezone builds exact UTC instant without +3h drift", () => {
		const timezone = "Europe/Moscow";
		const dateKey = "2026-11-22";
		const hour = "14:00";
		const durationMinutes = 30;

		const { startIso, endIso } = safeBuildSlotIso(dateKey, hour, durationMinutes, timezone);

		// In Moscow (UTC+3), 14:00 corresponds to 11:00 UTC
		assert.equal(startIso, "2026-11-22T11:00:00.000Z");
		assert.equal(endIso, "2026-11-22T11:30:00.000Z");

		// Round-trip verification: rendering this ISO in clinic timezone yields exactly 14:00
		const renderedLocal = toDateTimeLocalValue(startIso, timezone);
		assert.equal(renderedLocal, "2026-11-22T14:00");
	});

	it("2. safeBuildSlotIso with Europe/Samara timezone builds exact UTC instant without +4h drift", () => {
		const timezone = "Europe/Samara";
		const dateKey = "2026-11-22";
		const hour = "15:30";
		const durationMinutes = 45;

		const { startIso, endIso } = safeBuildSlotIso(dateKey, hour, durationMinutes, timezone);

		// In Samara (UTC+4), 15:30 corresponds to 11:30 UTC
		assert.equal(startIso, "2026-11-22T11:30:00.000Z");
		assert.equal(endIso, "2026-11-22T12:15:00.000Z");

		const renderedLocal = toDateTimeLocalValue(startIso, timezone);
		assert.equal(renderedLocal, "2026-11-22T15:30");
	});

	it("3. Suggested slot application accurately calculates target ISO in clinic timezone", () => {
		const timezone = "Europe/Moscow";
		const draftStartsAt = "2026-11-22T08:00:00.000Z"; // 11:00 MSK
		const slotTime = "14:30";
		const durationMs = 30 * 60_000;

		const [hh, mm] = slotTime.split(":").map(Number);
		assert.ok(hh !== undefined && mm !== undefined);

		const localDateStr = toDateTimeLocalValue(draftStartsAt, timezone).slice(0, 10);
		const targetLocalStr = `${localDateStr}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
		const targetStartIso = fromDateTimeLocalValue(targetLocalStr, timezone);
		const parsedStartMs = Date.parse(targetStartIso);
		const newStartIso = new Date(parsedStartMs).toISOString();
		const newEndIso = new Date(parsedStartMs + durationMs).toISOString();

		// In Moscow, 14:30 is 11:30 UTC
		assert.equal(newStartIso, "2026-11-22T11:30:00.000Z");
		assert.equal(newEndIso, "2026-11-22T12:00:00.000Z");

		assert.equal(toDateTimeLocalValue(newStartIso, timezone), "2026-11-22T14:30");
	});

	it("4. Overbooking schema & slot-map accurately index and validate moved slots in clinic timezone", () => {
		const validMove = updateAppointmentSchema.safeParse({
			startsAt: "2026-11-22T12:00:00.000Z",
			endsAt: "2026-11-22T12:30:00.000Z",
			allowOverbooking: false,
		});
		assert.equal(validMove.success, true);
		if (validMove.success) {
			assert.equal(validMove.data.allowOverbooking, false);
		}

		const explicitOverbook = updateAppointmentSchema.safeParse({
			allowOverbooking: true,
			allowEmergencyOverride: true,
		});
		assert.equal(explicitOverbook.success, true);
		if (explicitOverbook.success) {
			assert.equal(explicitOverbook.data.allowOverbooking, true);
			assert.equal(explicitOverbook.data.allowEmergencyOverride, true);
		}

		const unknownFieldRejected = updateAppointmentSchema.safeParse({
			allowOverbooking: false,
			rogueInjectedFlag: true,
		});
		assert.equal(unknownFieldRejected.success, false);

		const slot = safeBuildSlotIso("2026-11-22", "14:00", 30, "Europe/Moscow");
		const appts: Appointment[] = [
			{
				id: "11111111-1111-4111-8111-111111111111",
				organizationId: "22222222-2222-4222-8222-222222222222",
				patientId: "33333333-3333-4333-8333-333333333333",
				doctorUserId: "doc-1",
				chairId: "chair-1",
				startsAt: slot.startIso,
				endsAt: slot.endIso,
				status: "planned",
				reason: "Осмотр",
			},
		];
		const map = buildDoctorSlotAppointmentsMap(
			appts,
			"2026-11-22",
			["14:00", "14:30"],
			30,
			toDateTimeLocalValue,
			"Europe/Moscow",
		);
		assert.equal(map.get("doc-1_14:00")?.length, 1);
		assert.equal(map.get("doc-1_14:30"), undefined);
	});
});
