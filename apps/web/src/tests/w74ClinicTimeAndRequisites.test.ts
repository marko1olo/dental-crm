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
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { formatPatientPrescriptionMemo } from "../components/prescriptions/generator/prescriptionMemoFormatter.js";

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
		assert.equal(html.includes("Стоматологическая клиника"), false, "Must not substitute phantom clinic name");
		assert.ok(html.includes('<div class="subtitle">Смена № 1 |'), "Empty clinic name must not leave leading pipe");
	});

	it("formatPatientPrescriptionMemo resolves clinicTimezone dynamically without UTC slice fallback", () => {
		const before = new Date();
		const westTz = "Etc/GMT+12";
		const eastTz = "Pacific/Kiritimati";
		const westMemo = formatPatientPrescriptionMemo({
			clinicName: "Стоматология Казань",
			clinicPhone: "+7 (843) 200-10-20",
			patientName: "Петров И.И.",
			doctorName: "Смирнова Е.В.",
			prescriptionDate: "",
			clinicTimezone: westTz,
			medications: [{ id: "m1", tradeNameRu: "Нимесил 100 мг", signaRu: "S. По 1 пакетику 2 раза в день" }],
		});
		const eastMemo = formatPatientPrescriptionMemo({
			clinicName: "Стоматология Владивосток",
			clinicPhone: "",
			patientName: "Иванов А.С.",
			doctorName: "Орлова Н.В.",
			prescriptionDate: "",
			clinicTimezone: eastTz,
			medications: [],
		});
		const after = new Date();
		const westExpected = [formatInClinicTz(before, westTz, "DD.MM.YYYY"), formatInClinicTz(after, westTz, "DD.MM.YYYY")];
		const eastExpected = [formatInClinicTz(before, eastTz, "DD.MM.YYYY"), formatInClinicTz(after, eastTz, "DD.MM.YYYY")];

		assert.ok(westMemo.includes("Стоматология Казань"));
		assert.ok(westMemo.includes("+7 (843) 200-10-20"));
		assert.ok(westMemo.includes("Способ применения: По 1 пакетику 2 раза в день"));
		assert.ok(westExpected.some((d) => westMemo.includes(`Дата назначения: ${d}`)));
		assert.ok(eastExpected.some((d) => eastMemo.includes(`Дата назначения: ${d}`)));
		const westDateMatch = westMemo.match(/Дата назначения: (\d{2}\.\d{2}\.\d{4})/);
		const eastDateMatch = eastMemo.match(/Дата назначения: (\d{2}\.\d{2}\.\d{4})/);
		assert.ok(westDateMatch && eastDateMatch);
		assert.notEqual(westDateMatch[1], eastDateMatch[1]);
	});
});
