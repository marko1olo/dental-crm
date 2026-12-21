import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildRecallQuickBookingSlot } from "../components/recalls/recallBookingHelper.js";
import { calculateNextGeneralCleaningDate, validateGeneralCleaningSchedule } from "../components/sanpin/disinfection/generalCleaningScheduleValidator.js";
import { executeShiftSanpinAutoClose } from "../components/sanpin/shiftCloser/shiftAutoCloseEngine.js";
import { generateMedicalWasteTransferAct } from "../components/sanpin/waste/wasteTransferActGenerator.js";
import {
	generateAcquiringReconciliationPrintHtml,
	reconcileAcquiringWithKkt,
} from "../components/shift/acquiringReconciliation.js";
import { buildPatientMemoText } from "../components/prescriptions/prescriptionMemoFormatter.js";

describe("W74 clinicTimezone midnight rollover & fake-requisites guard", () => {
	// 2026-12-31T20:30:00Z = 2026-12-31 23:30 MSK (UTC+3), 2027-01-01 01:30 Yekaterinburg (UTC+5), 2027-01-01 06:30 Vladivostok (UTC+10)
	const mskLateEvening = "2026-12-31T20:30:00Z";
	// 2026-12-31T21:30:00Z = 2026-12-31 21:30 UTC, 2027-01-01 00:30 MSK (UTC+3), 2027-01-01 02:30 Yekaterinburg (UTC+5), 2027-01-01 07:30 Vladivostok (UTC+10)
	const mskRollover = "2026-12-31T21:30:00Z";
	// 2026-12-31T19:30:00Z = 2026-12-31 22:30 MSK, 2027-01-01 00:30 Yekaterinburg (UTC+5), 2027-01-01 05:30 Vladivostok (UTC+10)
	const ekbRollover = "2026-12-31T19:30:00Z";
	// 2026-12-31T14:30:00Z = 2026-12-31 17:30 MSK, 2026-12-31 19:30 Yekaterinburg, 2027-01-01 00:30 Vladivostok (UTC+10)
	const vvoRollover = "2026-12-31T14:30:00Z";

	it("generateMedicalWasteTransferAct resolves actDate across 3 RF timezones (23:30 MSK vs 00:30 EKB/VVO) and rejects invalid TZ cleanly", () => {
		const mskEveningAct = generateMedicalWasteTransferAct({
			actNumber: "W-0",
			records: [],
			clinicTimezone: "Europe/Moscow",
			referenceDate: mskLateEvening,
		});
		const ekbAfterMidnightAct = generateMedicalWasteTransferAct({
			actNumber: "W-0b",
			records: [],
			clinicTimezone: "Asia/Yekaterinburg",
			referenceDate: mskLateEvening,
		});
		const mskAct = generateMedicalWasteTransferAct({
			actNumber: "W-1",
			records: [],
			clinicTimezone: "Europe/Moscow",
			referenceDate: mskRollover,
		});
		const utcAct = generateMedicalWasteTransferAct({
			actNumber: "W-2",
			records: [],
			clinicTimezone: "UTC",
			referenceDate: mskRollover,
		});
		const ekbAct = generateMedicalWasteTransferAct({
			actNumber: "W-3",
			records: [],
			clinicTimezone: "Asia/Yekaterinburg",
			referenceDate: ekbRollover,
		});
		const vvoAct = generateMedicalWasteTransferAct({
			actNumber: "W-4",
			records: [],
			clinicTimezone: "Asia/Vladivostok",
			referenceDate: vvoRollover,
		});
		const invalidTzAct = generateMedicalWasteTransferAct({
			actNumber: "W-5",
			records: [],
			clinicTimezone: "Invalid/Zone",
			referenceDate: mskRollover,
		});

		assert.equal(mskEveningAct.actDate, "2026-12-31");
		assert.equal(ekbAfterMidnightAct.actDate, "2027-01-01");
		assert.equal(mskAct.actDate, "2027-01-01");
		assert.equal(utcAct.actDate, "2026-12-31");
		assert.equal(ekbAct.actDate, "2027-01-01");
		assert.equal(vvoAct.actDate, "2027-01-01");
		assert.equal(invalidTzAct.actDate, "2027-01-01");
	});

	it("calculateNextGeneralCleaningDate and validateGeneralCleaningSchedule handle midnight rollover in MSK/EKB/VVO", () => {
		assert.equal(
			calculateNextGeneralCleaningDate("not-a-date", "Europe/Moscow", mskRollover),
			"2027-01-08",
		);
		assert.equal(
			calculateNextGeneralCleaningDate("not-a-date", "UTC", mskRollover),
			"2027-01-07",
		);
		assert.equal(
			calculateNextGeneralCleaningDate("not-a-date", "Asia/Yekaterinburg", ekbRollover),
			"2027-01-08",
		);
		assert.equal(
			calculateNextGeneralCleaningDate("not-a-date", "Asia/Vladivostok", vvoRollover),
			"2027-01-08",
		);

		const mskStatus = validateGeneralCleaningSchedule(
			"2026-12-24",
			"Хирургия",
			"surgical",
			undefined,
			"Europe/Moscow",
			mskRollover,
		);
		assert.equal(mskStatus.daysElapsed, 8);
		assert.equal(mskStatus.isOverdue, true);

		const utcStatus = validateGeneralCleaningSchedule(
			"2026-12-24",
			"Хирургия",
			"surgical",
			undefined,
			"UTC",
			mskRollover,
		);
		assert.equal(utcStatus.daysElapsed, 7);
		assert.equal(utcStatus.isOverdue, false);
	});

	it("executeShiftSanpinAutoClose propagates clinicTimezone and referenceDate into Form 257 and PSO batches", () => {
		const mskClose = executeShiftSanpinAutoClose({
			visitsCount: 4,
			clinicTimezone: "Europe/Moscow",
			referenceDate: mskRollover,
		});
		assert.equal(mskClose.date, "2027-01-01");
		assert.ok(mskClose.form257Records.every((r) => r.date === "2027-01-01"));
		assert.ok(mskClose.psoBatches.every((b) => b.date === "2027-01-01"));

		const vvoClose = executeShiftSanpinAutoClose({
			visitsCount: 4,
			clinicTimezone: "Asia/Vladivostok",
			referenceDate: vvoRollover,
		});
		assert.equal(vvoClose.date, "2027-01-01");

		const ekbEarlierClose = executeShiftSanpinAutoClose({
			visitsCount: 4,
			clinicTimezone: "Asia/Yekaterinburg",
			referenceDate: vvoRollover,
		});
		assert.equal(ekbEarlierClose.date, "2026-12-31");
	});

	it("buildRecallQuickBookingSlot uses clinicTimezone when dueDate is empty", () => {
		const baseCandidate = {
			id: "rec-1",
			patientId: "p-1",
			fullName: "Тестовый Пациент",
			phone: null,
			cycleType: "hygiene" as const,
			lastVisitDate: "2026-06-01",
			dueDate: "",
			daysOverdue: 0,
			urgencyStatus: "due_now" as const,
			status: "due_now" as const,
		};
		const mskSlot = buildRecallQuickBookingSlot(baseCandidate, "Europe/Moscow", mskRollover);
		const utcSlot = buildRecallQuickBookingSlot(baseCandidate, "UTC", mskRollover);
		const vvoSlot = buildRecallQuickBookingSlot(baseCandidate, "Asia/Vladivostok", vvoRollover);

		assert.equal(mskSlot.dateKey, "2027-01-01");
		assert.equal(utcSlot.dateKey, "2026-12-31");
		assert.equal(vvoSlot.dateKey, "2027-01-01");
	});

	it("generateAcquiringReconciliationPrintHtml uses clinicTimezone and avoids hardcoded fake brand fallback", () => {
		const report = reconcileAcquiringWithKkt([], []);
		const html = generateAcquiringReconciliationPrintHtml(report, {
			clinicTimezone: "Asia/Vladivostok",
			referenceDate: vvoRollover,
		});
		assert.ok(html.includes("2027-01-01"), "Reconciliation report must print Vladivostok local date");
		assert.equal(html.includes("ДЕНТЕ СТОМАТОЛОГИЯ"), false, "Must not substitute fake brand name");
		assert.ok(html.includes("Стоматологическая клиника"));
	});

	it("buildPatientMemoText stays safe without UTC slice fallback", () => {
		const memo = buildPatientMemoText({
			clinic: "Стоматология Казань",
			phone: "+7 (843) 200-10-20",
			patientName: "Петров И.И.",
			docName: "Смирнова Е.В.",
			prescriptionDate: "",
			activeItems: [],
		});
		assert.ok(memo.includes("Стоматология Казань"));
	});
});
