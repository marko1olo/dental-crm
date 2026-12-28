import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildDemoChairShiftRows } from "../../services/demo/deepSeeder/clinicalScheduleSeeder.js";

describe("ROT-035 clinicalScheduleSeeder Chair 2 Split-Shift (6G Real SUT)", () => {
	it("builds Orlov (09:00-15:00) and Gromov (15:00-21:00) on Chair 2 without overlapping full-day 09:00-21:00 shifts", () => {
		const shiftRows = buildDemoChairShiftRows({
			organizationId: "11111111-1111-4111-8111-111111111111",
			doctorUserId: "doc-sokolov",
			orthopedistUserId: "doc-orlov",
			surgeonUserId: "doc-gromov",
			primaryChairId: "chair-1",
			chair2Id: "chair-2",
			chair3Id: "chair-3",
			todayIso: "2026-12-24",
			tomorrowIso: "2026-12-25",
			doctorNamesById: new Map([
				["doc-sokolov", "Терапевт Тестовый"],
				["doc-orlov", "Ортопед Тестовый"],
				["doc-gromov", "Хирург Тестовый"],
			]),
		});

		const chair2TodayShifts = shiftRows.filter(
			(s) => s.chairId === "chair-2" && s.dateIso === "2026-12-24",
		);
		assert.equal(chair2TodayShifts.length, 2, "Chair 2 today must have exactly 2 split shifts");

		const orlovToday = chair2TodayShifts.find((s) => s.doctorId === "doc-orlov");
		const gromovToday = chair2TodayShifts.find((s) => s.doctorId === "doc-gromov");

		assert.ok(orlovToday, "Orlov must have morning shift on Chair 2");
		assert.ok(gromovToday, "Gromov must have evening shift on Chair 2");
		assert.equal(orlovToday.doctorName, "Ортопед Тестовый");
		assert.equal(gromovToday.doctorName, "Хирург Тестовый");
		assert.equal(orlovToday.startTime, "09:00");
		assert.equal(orlovToday.endTime, "15:00");
		assert.equal(gromovToday.startTime, "15:00");
		assert.equal(gromovToday.endTime, "21:00");
		assert.notEqual(
			`${orlovToday.startTime}-${orlovToday.endTime}`,
			`${gromovToday.startTime}-${gromovToday.endTime}`,
			"Chair 2 morning and evening shifts must never share identical 09:00-21:00 hours",
		);

		const chair1TodayShifts = shiftRows.filter(
			(s) => s.chairId === "chair-1" && s.dateIso === "2026-12-24",
		);
		assert.equal(chair1TodayShifts.length, 1);
		assert.equal(chair1TodayShifts[0]?.doctorName, "Терапевт Тестовый");
		assert.equal(chair1TodayShifts[0]?.startTime, "09:00");
		assert.equal(chair1TodayShifts[0]?.endTime, "21:00");

		// Without doctorNamesById, no hardcoded ФИО may leak
		const unmappedRows = buildDemoChairShiftRows({
			organizationId: "11111111-1111-4111-8111-111111111111",
			doctorUserId: "doc-sokolov",
			orthopedistUserId: "doc-orlov",
			surgeonUserId: "doc-gromov",
			primaryChairId: "chair-1",
			chair2Id: "chair-2",
			chair3Id: "chair-3",
			todayIso: "2026-12-24",
			tomorrowIso: "2026-12-25",
		});
		for (const row of unmappedRows) {
			assert.equal(row.doctorName, "", `Expected empty doctorName without lookup map, got "${row.doctorName}"`);
		}
	});
});
