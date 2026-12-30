import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildRecallQuickBookingSlot } from "../components/recalls/recallBookingHelper.js";
// [TEST REMOVAL] Removed 3 dead SanPiN simulator imports & tests deleted via 2FP in 875a8a1f18 (ROT-059):
// generalCleaningScheduleValidator.ts, shiftAutoCloseEngine.ts, wasteTransferActGenerator.ts.
import {
	generateAcquiringReconciliationPrintHtml,
	reconcileAcquiringWithKkt,
} from "../components/shift/acquiringReconciliation.js";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { formatPatientPrescriptionMemo } from "../components/prescriptions/prescriptionMemoFormatter.js";

describe("W74 clinicTimezone midnight rollover & fake-requisites guard", () => {
	// 2026-12-31T21:30:00Z = 2026-12-31 21:30 UTC, 2027-01-01 00:30 MSK (UTC+3), 2027-01-01 02:30 Yekaterinburg (UTC+5), 2027-01-01 07:30 Vladivostok (UTC+10)
	const mskRollover = "2026-12-31T21:30:00Z";
	// 2026-12-31T14:30:00Z = 2026-12-31 17:30 MSK, 2026-12-31 19:30 Yekaterinburg, 2027-01-01 00:30 Vladivostok (UTC+10)
	const vvoRollover = "2026-12-31T14:30:00Z";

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
		assert.ok(westExpected.some((d) => westMemo.includes(`Дата: ${d}`)));
		assert.ok(eastExpected.some((d) => eastMemo.includes(`Дата: ${d}`)));
		const westDateMatch = westMemo.match(/Дата: (\d{2}\.\d{2}\.\d{4})/);
		const eastDateMatch = eastMemo.match(/Дата: (\d{2}\.\d{2}\.\d{4})/);
		assert.ok(westDateMatch && eastDateMatch);
		assert.notEqual(westDateMatch[1], eastDateMatch[1]);
	});
});
